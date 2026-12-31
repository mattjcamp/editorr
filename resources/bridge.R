# Loaded by editorr when it starts R. It runs your own .Rprofile as usual, then
# lets the app ask this R session three things: what is in the environment, what
# is in a dataset, and how to complete a name. It uses base R only.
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

  describe <- function(name) {
    # Looking at a lazy or active binding would run its code, so don't.
    if (bindingIsActive(as.name(name), globalenv())) return(c("other", "active binding"))
    x <- get(name, envir = globalenv(), inherits = FALSE)
    if (is_table(x)) {
      return(c("table", paste(format(nrow(x), big.mark = ","), "\u00d7", ncol(x))))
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

  # --- Environment and completion --------------------------------------------
  state_json <- function() {
    objects <- vapply(ls(globalenv()), function(name) {
      d <- tryCatch(describe(name), error = function(e) c("other", ""))
      json_object(name = json_string(name), kind = json_string(d[1L]), detail = json_string(d[2L]))
    }, "")
    ids <- pending
    pending <<- character()
    opened <- vapply(ids, view_json, "")
    json_object(
      version = json_string(paste0(R.version$major, ".", R.version$minor))
      , objects = json_array(objects)
      , views = json_array(opened)
    )
  }

  complete_json <- function(line, word) {
    # The same engine that Tab uses in the R console.
    u <- asNamespace("utils")
    found <- tryCatch({
      u$.assignLinebuffer(line)
      u$.assignEnd(nchar(line))
      token <- u$.guessTokenFromLine()
      u$.completeToken()
      list(token = token, items = u$.retrieveCompletions())
    }, error = function(e) list(token = "", items = character()))
    items <- utils::head(unique(found$items[nzchar(found$items)]), 200L)

    # Columns of the datasets in memory, since that is what pipelines talk about.
    columns <- character()
    from <- character()
    if (nzchar(word) && identical(found$token, word)) {
      for (name in ls(globalenv())) {
        if (bindingIsActive(as.name(name), globalenv())) next
        x <- get(name, envir = globalenv(), inherits = FALSE)
        if (!is.data.frame(x)) next
        hit <- names(x)[startsWith(tolower(names(x)), tolower(word))]
        hit <- utils::head(setdiff(hit, columns), 50L)
        columns <- c(columns, hit)
        from <- c(from, rep(name, length(hit)))
      }
    }
    json_object(
      token = json_string(found$token)
      , items = json_array(json_string(items))
      , columns = json_array(json_string(columns))
      , from = json_array(json_string(from))
    )
  }

  handler <- function(path, query, body, headers) {
    q <- if (is.null(query)) list() else as.list(query)
    if (!nzchar(token) || !identical(q$token, token)) {
      return(list(payload = "no", "content-type" = "text/plain", "status code" = 403L))
    }
    result <- tryCatch(
      switch(
        basename(path)
        , state = state_json()
        , page = page_json(q)
        , open = {
          add_view(get(q$name, envir = globalenv()), q$name)
          state_json()
        }
        , close = {
          if (exists(q$id, envir = views, inherits = FALSE)) rm(list = q$id, envir = views)
          "{}"
        }
        , complete = complete_json(q$line, q$word)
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
