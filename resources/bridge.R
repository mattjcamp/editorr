# Loaded by editorr when it starts R. It runs your own .Rprofile as usual, then
# lets the app ask this R session what is in the environment, what is in a
# dataset, how to complete a name, and what the help says about it. It also runs
# the SQL you send from a .sql file, and exports tables. It uses base R only, apart
# from DBI once you have opened a database connection with it, and readr or writexl
# when you export.
#
# The questions arrive through R's built-in help server, because that can answer
# while R waits at the prompt. Every request must carry a token that only the app
# knows.

local({
  token <- Sys.getenv("EDITORR_TOKEN")
  handshake <- Sys.getenv("EDITORR_HANDSHAKE")
  user_profile <- Sys.getenv("EDITORR_USER_PROFILE")
  Sys.unsetenv(c("EDITORR_TOKEN", "EDITORR_HANDSHAKE", "EDITORR_USER_PROFILE", "R_PROFILE_USER"))
  if (nzchar(user_profile)) Sys.setenv(R_PROFILE_USER = user_profile)

  views <- new.env(parent = emptyenv())
  pending <- character()
  counter <- 0L

  # --- JSON ---------------------------------------------------------------
  json_string <- function(x) {
    if (!length(x)) return(character())
    x <- iconv(enc2utf8(as.character(x)), "UTF-8", "UTF-8", sub = "byte")
    missing <- is.na(x)
    x <- gsub("\\", "\\\\", x, fixed = TRUE)
    x <- gsub("\"", "\\\"", x, fixed = TRUE)
    x <- gsub("\n", "\\n", x, fixed = TRUE)
    x <- gsub("\r", "\\r", x, fixed = TRUE)
    x <- gsub("\t", "\\t", x, fixed = TRUE)
    x <- gsub("[\001-\037]", " ", x)
    x <- paste0("\"", x, "\"")
    x[missing] <- "null"
    x
  }
  json_array <- function(items) paste0("[", paste(items, collapse = ","), "]")
  json_object <- function(...) {
    items <- list(...)
    paste0("{", paste0("\"", names(items), "\":", items, collapse = ","), "}")
  }
  json_count <- function(x) format(x, scientific = FALSE, trim = TRUE)

  # --- Describing values --------------------------------------------------
  type_of <- function(x) {
    if (is.factor(x)) return("fct")
    if (inherits(x, "Date")) return("date")
    if (inherits(x, "POSIXt")) return("dttm")
    if (inherits(x, "difftime")) return("time")
    if (is.data.frame(x)) return("df")
    switch(
      typeof(x)
      , logical = "lgl"
      , integer = "int"
      , double = "dbl"
      , character = "chr"
      , complex = "cpl"
      , list = "list"
      , typeof(x)
    )
  }
  is_table <- function(x) is.data.frame(x) || (is.matrix(x) && is.atomic(x))

  describe <- function(name, env = globalenv()) {
    # Looking at a lazy or active binding would run its code, so don't.
    if (bindingIsActive(as.name(name), env)) return(c("other", "active binding"))
    x <- get(name, envir = env, inherits = FALSE)
    if (is_table(x)) {
      return(c("table", paste(format(nrow(x), big.mark = ","), "\u00d7", ncol(x))))
    }
    if (is_connection(x)) {
      if (!is_open(x)) return(c("other", "closed connection"))
      return(c("connection", connection_label(x)))
    }
    if (is.function(x)) return(c("function", "function"))
    if (is.atomic(x) && length(x) == 1L && is.null(dim(x))) {
      text <- if (is.character(x)) paste0("\"", x, "\"") else format(x)
      return(c("value", substr(paste(text, collapse = " "), 1L, 60L)))
    }
    if (is.atomic(x) && !is.null(x)) {
      return(c("value", paste0(type_of(x), " [", format(length(x), big.mark = ","), "]")))
    }
    if (is.list(x) && !is.object(x)) return(c("value", paste0("list [", length(x), "]")))
    c("other", class(x)[1L])
  }

  # --- Database connections -------------------------------------------------
  # An open connection has loaded DBI already, so nothing here needs to.
  is_connection <- function(x) inherits(x, "DBIConnection") && isNamespaceLoaded("DBI")
  is_open <- function(x) {
    isTRUE(tryCatch(DBI::dbIsValid(x), error = function(e) {
      # Older packages can't tell, but they fail to describe a closed one.
      tryCatch(is.list(DBI::dbGetInfo(x)), error = function(e) FALSE)
    }))
  }

  # What the database says about itself, as far as its package passes it on.
  connection_facts <- function(x) {
    info <- tryCatch(suppressWarnings(DBI::dbGetInfo(x)), error = function(e) list())
    fact <- function(...) {
      for (name in c(...)) {
        value <- info[[name]]
        if (is.atomic(value) && length(value) == 1L && !is.na(value) && nzchar(value)) return(as.character(value))
      }
      ""
    }
    type <- class(x)[1L]
    known <- c(
      SQLiteConnection = "SQLite"
      , PqConnection = "PostgreSQL"
      , PostgreSQLConnection = "PostgreSQL"
      , MariaDBConnection = "MariaDB"
      , duckdb_connection = "DuckDB"
      , BigQueryConnection = "BigQuery"
    )
    type <- if (type %in% names(known)) known[[type]]
      else if (nzchar(fact("dbms.name"))) fact("dbms.name")
      else sub("_?connection$", "", type, ignore.case = TRUE)
    database <- fact("dbname")
    if (type %in% c("SQLite", "DuckDB") && database %in% c("", ":memory:")) database <- "in memory"
    c(
      Type = type
      , Database = database
      , Server = fact("servername", "host")
      , Port = fact("port")
      , User = fact("username", "user")
      , Version = fact("db.version", "serverVersion")
    )
  }

  # The label is wanted after every command, so only ask the database once.
  labels <- list()
  connection_label <- function(x) {
    for (known in labels) if (identical(known$connection, x)) return(known$label)
    facts <- connection_facts(x)
    label <- paste(c(facts[["Type"]], if (nzchar(facts[["Database"]])) basename(facts[["Database"]])), collapse = " \u00b7 ")
    labels <<- c(utils::tail(labels, 20L), list(list(connection = x, label = label)))
    label
  }

  # The simpler package keeps an active connection of its own, which grab(),
  # query() and others use. It and the app should never disagree.
  simpler_connection <- "simpler::active_conn()"
  simpler_has <- function(name) isNamespaceLoaded("simpler") && name %in% getNamespaceExports("simpler")

  current <- ""
  seen_open <- character()
  sql_runs <- 0L
  sql_results <- 0L

  open_connections <- function() {
    found <- list()
    for (name in ls(globalenv())) {
      if (bindingIsActive(as.name(name), globalenv())) next
      x <- get(name, envir = globalenv(), inherits = FALSE)
      if (is_connection(x) && is_open(x)) found[[name]] <- x
    }
    found
  }

  # Which connection SQL goes to. It never moves to another one by itself when
  # the current one closes, since the wrong database is worse than none.
  update_current <- function() {
    found <- open_connections()
    active <- if (simpler_has("active_conn")) {
      tryCatch(getExportedValue("simpler", "active_conn")(), error = function(e) NULL)
    }
    if (!is.null(active)) {
      same <- names(found)[vapply(found, identical, NA, active)]
      if (!length(same)) {
        found[[simpler_connection]] <- active
        same <- simpler_connection
      }
      if (!current %in% same) current <<- same[1L]
    } else if (!current %in% names(found)) {
      fresh <- length(found) == 1L && !names(found) %in% seen_open
      current <<- if (fresh) names(found) else ""
    }
    seen_open <<- names(found)
    found
  }

  use_connection <- function(name) {
    x <- update_current()[[name]]
    if (is.null(x)) stop(name, " is not an open connection any more")
    current <<- name
    if (simpler_has("set_active_conn")) getExportedValue("simpler", "set_active_conn")(x)
  }

  run_sql <- function(conn, ...) {
    texts <- trimws(c(...))
    if (!is_connection(conn)) stop("this is not a database connection", call. = FALSE)
    if (!is_open(conn)) stop("this connection is closed, so open it again first", call. = FALSE)
    sql_runs <<- sql_runs + 1L
    last <- NULL
    for (i in seq_along(texts)) {
      data <- tryCatch({
        result <- DBI::dbSendQuery(conn, texts[i])
        tryCatch({
          if (NROW(DBI::dbColumnInfo(result))) DBI::dbFetch(result, n = -1)
          else DBI::dbGetRowsAffected(result)
        }, finally = DBI::dbClearResult(result))
      }, error = function(e) {
        stop(if (length(texts) > 1L) paste0("in statement ", i, ": "), conditionMessage(e), call. = FALSE)
      })
      if (is.data.frame(data)) {
        # A new name each time, so that it gets a tab of its own.
        sql_results <<- sql_results + 1L
        tab <- paste("SQL result", sql_results)
        add_view(data, tab)
        cat(
          "# ", format(nrow(data), big.mark = ","), " row", if (nrow(data) != 1L) "s"
          , " \u00d7 ", length(data), " column", if (length(data) != 1L) "s", ", in the tab ", tab, "\n"
          , sep = ""
        )
        last <- data
      } else if (grepl("^(insert|update|delete|merge|replace|with)\\b", texts[i], ignore.case = TRUE) && !is.na(data) && data >= 0) {
        cat("# ", format(data, big.mark = ","), " row", if (data != 1) "s", " changed\n", sep = "")
      } else {
        cat("# Done\n")
      }
    }
    # Invisible, but R still keeps it as .Last.value.
    invisible(last)
  }
  attach(list(editorr_sql = run_sql), name = "tools:editorr", warn.conflicts = FALSE)

  # --- Dataset views --------------------------------------------------------
  # How many decimals show every value to 7 significant digits, as R prints them.
  decimals_for <- function(x) {
    x <- x[is.finite(x)]
    if (!length(x)) return(0L)
    x <- x[seq_len(min(length(x), 2000L))]
    big <- max(abs(x))
    small <- abs(x[x != 0])
    if (big >= 1e15 || (length(small) && max(small) < 1e-4)) return(-1L)
    rounded <- signif(x, 7L)
    whole <- abs(x) >= 1e6
    rounded[whole] <- round(x[whole])
    for (d in 0:6) if (all(abs(round(rounded, d) - rounded) < 1e-9)) return(d)
    6L
  }

  cell_text <- function(x, decimals) {
    if (is.data.frame(x) || is.matrix(x)) return(rep(paste0("<", type_of(x), ">"), NROW(x)))
    if (is.list(x) && !inherits(x, "POSIXlt")) {
      return(vapply(x, function(v) {
        if (is.null(v)) NA_character_
        else if (is.data.frame(v)) paste0("<table ", nrow(v), " \u00d7 ", ncol(v), ">")
        else if (is.atomic(v) && length(v) == 1L) as.character(v)
        else paste0("<", type_of(v), " [", length(v), "]>")
      }, character(1L)))
    }
    missing <- is.na(x)
    out <- if (is.double(x) && !is.object(x)) {
      text <- if (decimals < 0L) character(length(x)) else formatC(x, digits = decimals, format = "f")
      # Never show a tiny number as if it were zero.
      precise <- which(decimals < 0L | (x != 0 & round(x, max(decimals, 0L)) == 0))
      text[precise] <- vapply(x[precise], format, "", digits = 7L)
      text
    } else if (is.factor(x) || !is.object(x)) {
      as.character(x)
    } else {
      format(x)
    }
    out <- as.character(out)
    out[missing] <- NA_character_
    size <- nchar(out, "chars", allowNA = TRUE)
    long <- !missing & !is.na(size) & size > 500L
    out[long] <- paste0(substr(out[long], 1L, 500L), "\u2026")
    out
  }

  add_view <- function(x, title) {
    if (is.matrix(x)) x <- as.data.frame(x)
    counter <<- counter + 1L
    id <- as.character(counter)
    cols <- seq_along(x)
    assign(id, list(
      title = title
      , data = x
      , rows = .row_names_info(x, 2L)
      , decimals = vapply(cols, function(j) {
        v <- .subset2(x, j)
        if (is.double(v) && !is.object(v)) decimals_for(v) else 0L
      }, integer(1L))
      , order_key = ""
      , order = NULL
    ), envir = views)
    pending <<- c(pending, id)
    id
  }

  view_json <- function(id) {
    v <- get(id, envir = views)
    head_rows <- seq_len(min(v$rows, 100L))
    cols <- vapply(seq_along(v$data), function(j) {
      x <- .subset2(v$data, j)
      sample <- cell_text(if (length(dim(x))) x[head_rows, , drop = FALSE] else x[head_rows], v$decimals[j])
      label <- attr(x, "label", exact = TRUE)
      json_object(
        name = json_string(names(v$data)[j])
        , type = json_string(type_of(x))
        , label = if (is.character(label) && length(label) == 1L) json_string(label) else "null"
        , chars = max(0L, nchar(sample, "width", allowNA = TRUE), na.rm = TRUE)
      )
    }, "")
    json_object(
      id = json_string(id)
      , title = json_string(v$title)
      , rows = json_count(v$rows)
      , columns = json_array(cols)
    )
  }

  # "> 5", "<= 10", "= 3", "1..10" for numbers and dates; otherwise "contains".
  keep_rows <- function(x, text) {
    text <- trimws(text)
    if (toupper(text) == "NA") return(is.na(x))
    orderable <- (is.numeric(x) && !is.factor(x)) || inherits(x, c("Date", "POSIXct"))
    if (orderable) {
      as_value <- function(s) {
        s <- trimws(s)
        if (inherits(x, "Date")) tryCatch(as.Date(s), error = function(e) NA)
        else if (inherits(x, "POSIXct")) tryCatch(as.POSIXct(s, tz = attr(x, "tzone")[1L] %||% ""), error = function(e) NA)
        else suppressWarnings(as.numeric(s))
      }
      between <- regmatches(text, regexec("^(.+?)\\.\\.(.+)$", text, perl = TRUE))[[1L]]
      if (length(between)) {
        low <- as_value(between[2L])
        high <- as_value(between[3L])
        if (!is.na(low) && !is.na(high)) return(!is.na(x) & x >= low & x <= high)
      }
      compare <- regmatches(text, regexec("^(>=|<=|!=|==|=|>|<)\\s*(.+)$", text))[[1L]]
      if (length(compare)) {
        value <- as_value(compare[3L])
        if (is.na(value)) return(rep(FALSE, length(x)))
        op <- if (compare[2L] == "=") "==" else compare[2L]
        return(!is.na(x) & match.fun(op)(x, value))
      }
      value <- if (is.numeric(x)) as_value(text) else NA
      if (!is.na(value)) return(!is.na(x) & x == value)
    }
    shown <- if (is.factor(x)) levels(x)[x] else if (is.list(x)) cell_text(x, 0L) else as.character(x)
    !is.na(shown) & grepl(tolower(text), tolower(shown), fixed = TRUE)
  }

  `%||%` <- function(a, b) if (is.null(a)) b else a

  row_order <- function(id, sort, desc, filters) {
    v <- get(id, envir = views)
    key <- paste(c(sort, desc, names(filters), filters), collapse = "\r")
    if (identical(v$order_key, key)) return(v$order)
    keep <- NULL
    for (f in names(filters)) {
      hit <- keep_rows(.subset2(v$data, as.integer(substring(f, 2L))), filters[[f]])
      keep <- if (is.null(keep)) hit else keep & hit
    }
    rows <- if (is.null(keep)) seq_len(v$rows) else which(keep)
    if (sort > 0L) {
      x <- .subset2(v$data, sort)
      x <- if (is.list(x)) cell_text(x, 0L)[rows] else x[rows]
      rows <- rows[order(x, decreasing = desc, na.last = TRUE)]
    }
    v$order_key <- key
    v$order <- rows
    assign(id, v, envir = views)
    rows
  }

  page_json <- function(q) {
    number <- function(name) as.integer(q[[name]])
    v <- get(q[["id"]], envir = views)
    filters <- q[grepl("^f[0-9]+$", names(q))]
    rows <- row_order(q[["id"]], number("sort"), q[["desc"]] == "1", filters)
    total <- length(rows)
    from <- number("from")
    rows <- if (from > total) integer() else rows[from:min(total, number("to"))]
    cols <- seq_len(length(v$data))
    cols <- cols[cols >= number("cfrom") & cols <= number("cto")]
    cells <- vapply(cols, function(j) {
      x <- .subset2(v$data, j)
      json_array(json_string(cell_text(
        if (length(dim(x))) x[rows, , drop = FALSE] else x[rows]
        , v$decimals[j]
      )))
    }, "")
    if (!length(rows)) cells <- rep("[]", length(cols))
    json_object(total = json_count(total), rows = json_array(rows), cells = json_array(cells))
  }

  # Writes what the table shows, in full: every row left after filtering, in the
  # order it is sorted. CSV uses readr, as the simpler package does.
  export_json <- function(q) {
    # After R restarts, another table can have the same id.
    v <- get0(q$id, envir = views, inherits = FALSE)
    if (is.null(v) || v$title != q$title) stop("R was restarted, so this table is out of date. Run View() again first")
    excel <- q$format == "xlsx"
    package <- if (excel) "writexl" else "readr"
    if (!requireNamespace(package, quietly = TRUE)) {
      stop("this needs the ", package, " package. Run install.packages(\"", package, "\") in the console first")
    }
    rows <- row_order(q$id, as.integer(q$sort), q$desc == "1", q[grepl("^f[0-9]+$", names(q))])
    if (excel && length(rows) > 1048575) {
      stop("an Excel sheet holds at most 1,048,575 rows, and this has ", format(length(rows), big.mark = ","), ". Filter it, or export it as CSV")
    }
    columns <- lapply(seq_along(v$data), function(j) .subset2(v$data, j))
    # The packages would leave some of these empty without saying so.
    nested <- vapply(columns, function(x) {
      length(dim(x)) > 1L || (is.list(x) && !inherits(x, "POSIXlt")) || is.complex(x) || is.raw(x)
    }, NA)
    if (any(nested)) {
      stop("a file can't hold what is in ", paste(names(v$data)[nested], collapse = ", "), ". Leave that out or turn it into text first")
    }
    data <- structure(
      lapply(columns, function(x) x[rows])
      , names = names(v$data)
      , row.names = .set_row_names(length(rows))
      , class = "data.frame"
    )
    if (excel) writexl::write_xlsx(data, q$path)
    else readr::write_csv(data, q$path, progress = FALSE)
    json_object(rows = json_count(length(rows)))
  }

  # --- Environment and completion --------------------------------------------
  state_json <- function() {
    connections <- update_current()
    objects <- vapply(ls(globalenv()), function(name) {
      d <- tryCatch(describe(name), error = function(e) c("other", ""))
      json_object(name = json_string(name), kind = json_string(d[1L]), detail = json_string(d[2L]))
    }, "")
    if (simpler_connection %in% names(connections)) {
      objects <- c(objects, json_object(
        name = json_string(simpler_connection)
        , kind = json_string("connection")
        , detail = json_string(connection_label(connections[[simpler_connection]]))
      ))
    }
    ids <- pending
    pending <<- character()
    opened <- vapply(ids, view_json, "")
    json_object(
      version = json_string(paste0(R.version$major, ".", R.version$minor))
      , objects = json_array(objects)
      , connection = if (nzchar(current)) json_string(current) else "null"
      , sqlRuns = sql_runs
      , views = json_array(opened)
    )
  }

  contains <- function(names, word) names[grepl(tolower(word), tolower(names), fixed = TRUE)]
  syntactic <- function(names) names[make.names(names) == names]

  group_json <- function(kind, name, items, from = character()) {
    if (!length(items)) return(NULL)
    json_object(
      kind = json_string(kind)
      , name = json_string(name)
      , items = json_array(json_string(items))
      , from = json_array(json_string(from))
    )
  }

  # The same engine that Tab uses in the R console.
  console_items <- function(line) {
    u <- asNamespace("utils")
    tryCatch({
      u$.assignLinebuffer(line)
      u$.assignEnd(nchar(line))
      token <- u$.guessTokenFromLine()
      u$.completeToken()
      items <- unique(u$.retrieveCompletions())
      list(token = token, items = items[nzchar(items)])
    }, error = function(e) list(token = "", items = character()))
  }

  # The function that code calls `call`, which can be "filter" or "dplyr::filter".
  # Never loads a package, because that runs its code.
  find_function <- function(call) {
    parts <- strsplit(call, "::", fixed = TRUE)[[1L]]
    if (length(parts) < 2L) return(get0(call, envir = globalenv(), mode = "function"))
    if (!isNamespaceLoaded(parts[1L])) return(NULL)
    tryCatch(getExportedValue(parts[1L], parts[2L]), error = function(e) NULL)
  }

  argument_names <- function(call) {
    f <- find_function(call)
    if (is.null(f)) return(character())
    found <- names(formals(args(f)))
    # Methods can have more arguments. For library(), R knows the packages.
    name <- sub("^.*::", "", call)
    if (identical(f, get0(name, envir = globalenv(), mode = "function"))) {
      more <- tryCatch(
        suppressWarnings(asNamespace("utils")$functionArgs(name, "", add.args = NULL))
        , error = function(e) character()
      )
      found <- c(found, more)
    }
    setdiff(unique(found), "...")
  }

  # What is attached, with the package the code referred to last at the front.
  # R's own packages come after the others, since nearly every line uses them.
  attached <- function(refs) {
    places <- search()
    places <- places[!grepl("^(\\.GlobalEnv|Autoloads|devtools_shims|tools:.*)$", places)]
    own <- paste0("package:", c("stats", "graphics", "grDevices", "utils", "datasets", "methods", "base"))
    envs <- lapply(places, as.environment)
    place_of <- function(ref) {
      if (endsWith(ref, "::")) return(match(paste0("package:", sub("::$", "", ref)), places))
      if (exists(ref, envir = globalenv(), inherits = FALSE)) return(NA_integer_)
      for (i in seq_along(envs)) if (exists(ref, envir = envs[[i]], inherits = FALSE)) return(i)
      NA_integer_
    }
    used <- vapply(refs, place_of, 1L, USE.NAMES = FALSE)
    named <- used[endsWith(refs, "::")]
    late <- places %in% own & !seq_along(places) %in% named
    places[order(late, match(seq_along(places), used))]
  }

  complete_json <- function(q) {
    word <- q$word
    groups <- list()
    add <- function(...) groups[[length(groups) + 1L]] <<- group_json(...)

    before <- substr(q$line, 1L, nchar(q$line) - nchar(word))
    member <- grepl("(\\$|@|::)$", before)
    if (q$quoted == "1" || member) {
      # Ask for everything after "sales$", to match any part of a name.
      found <- console_items(if (q$quoted == "1") q$line else before)
      token <- found$token
      if (q$quoted == "1" && endsWith(token, word)) token <- substr(token, 1L, nchar(token) - nchar(word))
      starts <- startsWith(found$items, token)
      found$items[starts] <- substring(found$items[starts], nchar(token) + 1L)
      items <- contains(found$items, word)
      of <- sub("(\\$|@|:::?)$", "", token)
      if (q$quoted == "1") add("other", "Files", items)
      else if (endsWith(before, "::")) add("package", of, items)
      else if (is.data.frame(get0(of, envir = globalenv(), inherits = FALSE))) add("columns", "", items, rep(of, length(items)))
      else add("other", of, items)
      return(json_object(groups = json_array(unlist(groups))))
    }

    if (q$call %in% c("library", "require", "requireNamespace", "loadNamespace")) {
      installed <- basename(dirname(Sys.glob(file.path(.libPaths(), "*", "DESCRIPTION"))))
      add("other", "Packages", contains(sort(unique(installed)), word))
      return(json_object(groups = json_array(unlist(groups))))
    }
    if (nzchar(q$call)) add("arguments", q$call, contains(argument_names(q$call), word))

    # Columns of the datasets in memory, since that is what pipelines talk about.
    if (nzchar(word)) {
      columns <- character()
      from <- character()
      for (name in ls(globalenv())) {
        if (bindingIsActive(as.name(name), globalenv())) next
        x <- get(name, envir = globalenv(), inherits = FALSE)
        if (!is.data.frame(x)) next
        hit <- setdiff(contains(names(x), word), c(columns, NA, ""))
        columns <- c(columns, hit)
        from <- c(from, rep(name, length(hit)))
      }
      add("columns", "", columns, from)
    }

    hidden <- startsWith(word, ".")
    objects <- ls(globalenv(), all.names = hidden)
    add("objects", "", contains(objects, word))
    seen <- objects
    places <- search()
    refs <- strsplit(q$refs, "\n", fixed = TRUE)[[1L]]
    shown <- attached(refs)
    for (place in shown) {
      items <- contains(ls(place, all.names = hidden), word)
      # Leave out what another package hides, because the name wouldn't mean this one.
      earlier <- places[seq_len(match(place, places) - 1L)]
      for (other in earlier) {
        if (length(items)) items <- items[!vapply(items, exists, NA, envir = as.environment(other), inherits = FALSE)]
      }
      # Methods such as as.list.data.frame are not for calling, so they need their first letters.
      if (place == "package:base") {
        methods <- paste(.S3_methods_table[, 1L], .S3_methods_table[, 2L], sep = ".")
        items <- items[!items %in% methods | (nzchar(word) & startsWith(items, word))]
      }
      add("package", sub("^package:", "", place), syntactic(items))
    }

    # Words like "function", and packages to follow with "::".
    if (nzchar(word)) {
      rest <- console_items(q$line)$items
      reserved <- c("if", "else", "repeat", "while", "function", "for", "next", "break", "TRUE", "FALSE", "NULL", "Inf", "NaN", "NA")
      add("other", "R", c(rest[endsWith(rest, "::")], reserved[startsWith(reserved, word)]))
    }
    json_object(groups = json_array(unlist(groups)))
  }

  # --- Help -------------------------------------------------------------------
  rd_tag <- function(x) {
    tag <- attr(x, "Rd_tag")
    if (is.null(tag)) "" else tag
  }

  # Help text as plain text: `code` in backticks, "\r" where a line must end.
  rd_raw <- function(x) {
    tag <- rd_tag(x)
    if (is.character(x)) return(if (tag == "COMMENT") "" else paste(x, collapse = ""))
    inner <- function(y = x) paste(vapply(y, rd_raw, "", USE.NAMES = FALSE), collapse = "")
    switch(
      tag
      , "\\code" = , "\\verb" = , "\\kbd" = , "\\command" = , "\\option" = paste0("`", gsub("`", "", inner(), fixed = TRUE), "`")
      , "\\preformatted" = paste0("\r", gsub("\n", "\r", inner(), fixed = TRUE), "\r")
      , "\\dots" = , "\\ldots" = "..."
      , "\\R" = "R"
      , "\\cr" = "\r"
      , "\\tab" = "  "
      , "\\dQuote" = paste0("\u201c", inner(), "\u201d")
      , "\\sQuote" = paste0("\u2018", inner(), "\u2019")
      , "\\Sexpr" = , "\\figure" = , "\\out" = , "USERMACRO" = , "\\newcommand" = , "\\renewcommand" = ""
      , "\\href" = , "\\tabular" = inner(x[[2L]])
      , "\\eqn" = , "\\deqn" = inner(x[[length(x)]])
      , "\\if" = if (grepl("text", inner(x[[1L]]))) inner(x[[2L]]) else ""
      , "\\ifelse" = if (grepl("text", inner(x[[1L]]))) inner(x[[2L]]) else inner(x[[3L]])
      , "\\item" = if (length(x) == 2L) paste0("\r\u2022 ", inner(x[[1L]]), ": ", inner(x[[2L]])) else "\r\u2022 "
      , "\\itemize" = , "\\enumerate" = , "\\describe" = paste0(inner(), "\r")
      , "\\section" = , "\\subsection" = paste0("\r\r", inner(x[[1L]]), "\r", inner(x[[2L]]))
      , inner()
    )
  }
  rd_text <- function(x) {
    text <- gsub("\n[ \t]*\n\\s*", "\r\r", rd_raw(x))
    text <- gsub("[ \t\n]+", " ", text)
    text <- gsub(" *\r *", "\r", text)
    trimws(gsub("\r", "\n", gsub("\r{3,}", "\r\r", text)))
  }

  read_rd <- function(name, package) {
    # A package loaded from its source folder has no built help, only man/.
    path <- tryCatch(getNamespaceInfo(package, "path"), error = function(e) "")
    pages <- list.files(file.path(path, "man"), "\\.[Rr]d$", full.names = TRUE)
    for (page in pages) {
      alias <- paste0("\\alias{", gsub("%", "\\%", name, fixed = TRUE), "}")
      if (any(grepl(alias, readLines(page, warn = FALSE), fixed = TRUE))) return(tools::parse_Rd(page))
    }
    found <- as.character(do.call(utils::help, list(name, package)))
    if (length(found)) asNamespace("utils")$.getHelpFile(found[1L])
  }

  # The help page for `name`, as a list of its sections.
  help_page <- function(name, packages) {
    for (package in unique(packages[nzchar(packages)])) {
      rd <- tryCatch(suppressWarnings(read_rd(name, package)), error = function(e) NULL)
      if (is.null(rd)) next
      tags <- vapply(rd, rd_tag, "")
      section <- function(tag) if (tag %in% tags) rd_text(rd[[match(tag, tags)]]) else ""
      # Packages that pass on a function from elsewhere have an empty page for it.
      if (section("\\name") == "reexports") next
      arguments <- character()
      if ("\\arguments" %in% tags) {
        for (item in rd[[match("\\arguments", tags)]]) {
          if (rd_tag(item) != "\\item" || length(item) != 2L) next
          named <- trimws(strsplit(gsub("`", "", rd_text(item[[1L]])), ",", fixed = TRUE)[[1L]])
          arguments[named] <- rd_text(item[[2L]])
        }
      }
      return(list(
        title = section("\\title")
        , description = section("\\description")
        , value = section("\\value")
        , details = section("\\details")
        , format = section("\\format")
        , arguments = arguments
      ))
    }
    list(title = "", description = "", value = "", details = "", format = "", arguments = character())
  }

  shorten <- function(text, size) if (nchar(text) > size) paste0(substr(text, 1L, size - 1L), "\u2026") else text

  params_json <- function(f, documented) {
    formal <- as.list(formals(args(f)))
    json_array(vapply(names(formal), function(name) {
      # An argument without a default holds R's empty name, which can't be put in a variable.
      none <- identical(formal[[name]], quote(expr = ))
      json_object(
        name = json_string(name)
        , value = if (none) "null" else json_string(shorten(paste(trimws(deparse(formal[[name]])), collapse = " "), 80L))
        , text = json_string(if (name %in% names(documented)) documented[[name]] else "")
      )
    }, ""))
  }

  columns_json <- function(x, most = 30L) {
    if (!is.data.frame(x)) return("[]")
    some <- utils::head(seq_along(x), most)
    json_array(vapply(some, function(j) column_json(names(x)[j], .subset2(x, j)), ""))
  }
  column_json <- function(name, x) {
    first <- if (length(dim(x))) x[0L, , drop = FALSE] else utils::head(x, 4L)
    label <- attr(x, "label", exact = TRUE)
    text <- if (is.character(label) && length(label) == 1L) label else {
      cells <- cell_text(first, if (is.double(first) && !is.object(first)) decimals_for(first) else 0L)
      cells[is.na(cells)] <- "NA"
      shorten(paste(cells, collapse = ", "), 60L)
    }
    json_object(name = json_string(name), type = json_string(type_of(x)), text = json_string(text))
  }

  # Bytes that R would read from disk to look at a package's object, if it can tell.
  stored_size <- function(name, env) {
    promise <- tryCatch(eval(call("substitute", as.name(name), env)), error = function(e) NULL)
    if (is.call(promise) && identical(promise[[1L]], quote(lazyLoadDBfetch)) && is.numeric(promise[[2L]])) promise[[2L]][2L] else 0
  }

  help_json <- function(kind, name, of) {
    title <- detail <- description <- value <- details <- ""
    params <- "null"
    columns <- "[]"
    home <- function(f) {
      env <- environment(f)
      if (is.null(env)) "base" else if (isNamespace(topenv(env))) getNamespaceName(topenv(env))[[1L]] else ""
    }
    if (kind == "arguments") {
      f <- find_function(of)
      plain <- sub("^.*::", "", of)
      page <- help_page(plain, c(home(f), if (plain != of) sub("::.*$", "", of)))
      description <- if (name %in% names(page$arguments)) page$arguments[[name]] else ""
      params <- params_json(f, character())
    } else if (kind == "columns") {
      x <- get(of, envir = globalenv(), inherits = FALSE)
      detail <- paste("in", of)
      columns <- json_array(column_json(name, x[[name]]))
    } else {
      env <- if (kind == "objects") globalenv()
        else if (paste0("package:", of) %in% search()) as.environment(paste0("package:", of))
        else asNamespace(of)
      package <- if (kind == "package") of else ""
      # Reading a big dataset takes seconds, and R can't do anything else meanwhile.
      large <- kind == "package" && stored_size(name, env) > 5e5
      what <- if (large) c("other", "Large dataset, so its columns are not read here")
        else tryCatch(describe(name, env), error = function(e) c("other", ""))
      x <- if (!large && what[2L] != "active binding") get0(name, envir = env, inherits = FALSE)
      page <- if (is.function(x)) help_page(name, c(home(x), package)) else help_page(name, package)
      title <- page$title
      description <- page$description
      value <- page$value
      details <- if (large && nzchar(page$format)) page$format else page$details
      if (is.function(x)) params <- params_json(x, page$arguments) else detail <- what[2L]
      columns <- columns_json(x)
    }
    json_object(
      title = json_string(title)
      , detail = json_string(detail)
      , description = json_string(description)
      , params = params
      , columns = columns
      , value = json_string(value)
      , details = json_string(details)
    )
  }

  # What unfolds under an object in the Environment tab.
  details_json <- function(name) {
    rows <- tables <- "[]"
    params <- "null"
    text <- ""
    more <- 0L
    x <- if (name == simpler_connection) update_current()[[name]]
      else if (!bindingIsActive(as.name(name), globalenv())) get(name, envir = globalenv(), inherits = FALSE)
    if (is_connection(x) && is_open(x)) {
      facts <- connection_facts(x)
      facts <- facts[nzchar(facts)]
      rows <- json_array(vapply(names(facts), function(n) {
        json_object(name = json_string(n), type = json_string(""), text = json_string(facts[[n]]))
      }, ""))
      found <- tryCatch(DBI::dbListTables(x), error = function(e) {
        text <<- paste("Couldn't list the tables:", conditionMessage(e))
        character()
      })
      more <- max(0L, length(found) - 500L)
      tables <- json_array(json_string(utils::head(sort(found), 500L)))
    } else if (is.data.frame(x)) {
      more <- max(0L, length(x) - 200L)
      rows <- columns_json(x, 200L)
    } else if (is.function(x)) {
      params <- params_json(x, character())
    } else {
      lines <- utils::capture.output(utils::str(x, max.level = 2L, list.len = 30L, give.attr = FALSE))
      text <- paste(c(utils::head(lines, 40L), if (length(lines) > 40L) "\u2026"), collapse = "\n")
    }
    json_object(
      rows = rows
      , tables = tables
      , params = params
      , text = json_string(text)
      , more = json_count(more)
    )
  }

  handler <- function(path, query, body, headers) {
    q <- if (is.null(body)) list() else as.list(body)
    if (!nzchar(token) || !identical(q$token, token)) {
      return(list(payload = "no", "content-type" = "text/plain", "status code" = 403L))
    }
    result <- tryCatch(
      switch(
        basename(path)
        , state = state_json()
        , page = page_json(q)
        , export = export_json(q)
        , open = {
          add_view(get(q$name, envir = globalenv()), q$name)
          state_json()
        }
        , use = {
          use_connection(q$name)
          state_json()
        }
        , details = details_json(q$name)
        , close = {
          if (exists(q$id, envir = views, inherits = FALSE)) rm(list = q$id, envir = views)
          "{}"
        }
        , complete = complete_json(q)
        , help = help_json(q$kind, q$name, q$of)
        , stop("unknown request")
      )
      , error = function(e) json_object(error = json_string(conditionMessage(e)))
    )
    list(payload = charToRaw(enc2utf8(result)), "content-type" = "application/json")
  }

  # --- View() ---------------------------------------------------------------
  original_view <- NULL
  view <- function(x, title) {
    if (missing(title)) {
      title <- paste(deparse(substitute(x), 500L), collapse = " ")
      # In a pipeline the name is just ".", which says nothing.
      if (title == ".") title <- "Result"
      if (nchar(title) > 40L) title <- paste0(substr(title, 1L, 39L), "\u2026")
    }
    force(x)
    if (!is_table(x)) {
      stop("editorr can only show tables for now, and this is a ", class(x)[1L], call. = FALSE)
    }
    add_view(x, title)
    invisible(NULL)
  }
  replace_view <- function(...) {
    # In the package and its namespace, so View() called by other packages works too.
    for (env in list(asNamespace("utils"), as.environment("package:utils"))) {
      unlockBinding("View", env)
      assign("View", view, envir = env)
      lockBinding("View", env)
    }
  }
  setHook(packageEvent("utils", "attach"), replace_view)

  # --- Installing packages --------------------------------------------------
  # Without a server set, install.packages() stops to ask for one. CRAN's own
  # address picks one nearby. This runs after your .Rprofile, so a server you set
  # there stays, and so do other repositories.
  choose_server <- function(...) {
    repos <- getOption("repos")
    unset <- repos %in% "@CRAN@"
    if (!length(repos)) repos <- c(CRAN = "https://cloud.r-project.org")
    else repos[unset] <- "https://cloud.r-project.org"
    options(repos = repos)
  }
  setHook(packageEvent("utils", "attach"), choose_server)

  port <- tryCatch({
    env <- get(".httpd.handlers.env", envir = asNamespace("tools"))
    assign("editorr", handler, envir = env)
    suppressMessages(tools::startDynamicHelp(NA))
  }, error = function(e) 0L)
  # Written under another name first, so the app never reads half a file.
  partial <- paste0(handshake, ".tmp")
  writeLines(as.character(port), partial)
  file.rename(partial, handshake)

  options(setWidthOnResize = TRUE)
})

# Now the .Rprofile that R would have loaded by itself.
local({
  files <- c(Sys.getenv("R_PROFILE_USER"), ".Rprofile", "~/.Rprofile")
  files <- files[nzchar(files) & file.exists(files)]
  if (length(files)) {
    tryCatch(
      sys.source(files[1L], envir = globalenv())
      , error = function(e) message("Error in ", files[1L], ": ", conditionMessage(e))
    )
  }
})
