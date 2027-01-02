# editorr

A custom code editor for R and the web stack

## Idea

I use Visual Studio Code as a tool primarily for R, website editing and writing in Markdown. I love this code editor for it's simplicity and it's customizability. This comes at a cost though because plugins don't usually work exactly how I would like and the features make the editor more complicated than it has to be.

The most common workflow for me is using R like a powerful command-line workbook for data analysis.

## Vision

- Organized by "Projects" which are folders on a computer that contains all the assets and files we need
- Light color scheme with code highlighting (basically looking like the light color github palette)
- R
-- Code completion, including functions from custom R packages
-- Code formating that follows the "tidyverse" methods
-- Supports viewing datasets and plots
-- Supports connections to private github repositories
-- Supports terminal and submits code in files to the R Console
-- Supports R dashboarding like Shiny and Notebooks (potentially including publishing dashboards)
- SQL
-- Supports code formatting
- Markdown
-- Formatted markdown viewing in the editor itself (you see the markdown when the cursor is on the line but the rest of the document appears formatted)

## Open Questions
- I am leaning towards building this in TypeScript, React and Vite similar to what we do in other projects. But I would not want it to run inside a browser but feel like a full app. Can these types of apps run on a system and use terminal commands etc?

## First version

A small app to find out whether this is worth continuing. It opens a project folder, edits R, SQL and Markdown files, runs R in a real console, formats code, and shows datasets as a table. Plots come later. (Until then `plot()` opens its own window, as it does from a terminal.)

You need [R](https://cran.r-project.org) and [Node.js](https://nodejs.org) 22.12 or newer.

```sh
npm install
npm run install-app
```

This puts `editorr.app` in Applications, so you can open it from there, Launchpad, Spotlight or the Dock. To update it, quit editorr, then run `git pull`, `npm install` and `npm run install-app`.

Drop a folder on the Dock icon to open it as a project. Right-click the icon for recent projects.

| Keys | What it does |
| --- | --- |
| ⌘↩ | Run the selection, or the whole statement under the cursor |
| ⇧⌘↩ | Run the whole file |
| ⇧⌘A | Format the selection or the file |
| ⌥- | Insert `<-`, in the editor or the console |
| ⇧⌘M | Insert `%>%`, in the editor or the console |
| ⌘. | Stop R |
| ⇧⌘0 | Restart R |
| ⌃1, ⌃2, ⌃3 | Go to the editor, the console or the environment |

The files and the environment are on the left. Click a heading to fold its list, which gives the space to the other one. Drag the line between them to share the height, or the line next to them to make both wider. Double-click a line to put it back. The app remembers all of this.

`View()` opens a dataset in a tab, also at the end of a pipeline or from inside a package. Click a column to sort it. Filters take text, `NA`, and for numbers and dates `> 10` or `1..5`.

`install.packages()` gets packages from CRAN's main address, without asking for a server first. To use another one, set `options(repos = ...)` in your `.Rprofile`.

While a dataset is in front, **File** has **Export as CSV…** and **Export as Excel…**. They write the rows the table shows, filtered and sorted as you see it, with every column in full.

- CSV goes through `readr::write_csv()`, as in `simpler`, and Excel through `writexl::write_xlsx()`. Each needs its package installed in R.
- Times are written in UTC, which is what both packages do. A missing value is `NA` in a CSV file and an empty cell in Excel.
- A column that holds lists or tables can't be exported, and the app says which one it is.

Suggestions appear as you type R, and Tab or Enter inserts one.

- They match anywhere in a name, so `data` finds `data_schools` and `this_is_a_dataset`.
- They are grouped: arguments, columns, your own objects, then each loaded package. The package your code used last, counting up from the cursor, comes first. The ones that come with R (base, stats and so on) go at the end, unless you name one, as in `stats::`.
- The help for the selected one shows next to it: how to call it, what each argument means, and the rest of its help page. For a dataset you see its columns, except for a big one inside a package, because reading it would hold up R. This works for any installed package, and for one loaded from its source folder.
- After a name typed in full, Enter starts a new line.

Click a picture in the file list to see it in a tab. It updates when the file does, so a plot you save again from R stays current. SVG files also have an **Edit as text** button.

Right-click anything in the file list for **Rename**, **Save As…** and **Delete**.

- Rename edits the name in the list. Enter keeps it and Escape doesn't. Open tabs follow, with their unsaved changes.
- Save As is for files. If the file is open, its tab goes on under the new name, and your unsaved changes go there instead of into the original. If you save it outside the project, the tab stays on the original.
- Delete asks first, then moves the file or folder to the Trash.

### How code is formatted

- Each function in a pipeline goes on its own line. A single step can stay where you put it.
- When arguments are split over lines, the comma leads the line. They are split when they don't fit in 80 characters, or when you split them yourself.
- Verbs that make columns, such as `mutate()` and `summarise()`, give each column a line.

SQL files follow the same idea:

```sql
SELECT
  r.region
  , COUNT(*) AS orders
FROM sales s
JOIN regions r ON r.id = s.region_id
WHERE s.year = 2026
  AND s.amount > 0
GROUP BY r.region
```

- Each step, such as `FROM`, a `JOIN` or `WHERE`, goes on its own line, and so does each condition. A plain `SELECT * FROM sales` can stay on one line.
- Two or more columns get a line each, with the comma in front.
- Keywords are in capitals. Names and functions stay as you typed them.
- It knows queries, `INSERT`, `UPDATE`, `DELETE`, and creating tables and views, as written for PostgreSQL, SQL Server and SQLite. Anything else, such as a stored procedure, stays exactly as it is.

Formatting only moves white space and comments, and puts SQL keywords in capitals. It checks that nothing else changed, and leaves the file alone if it did.

### Running SQL

SQL runs through R, on a connection you opened there with DBI or a package built on it, such as `con <- simpler::get_default_connection()`.

- ⌘↩ runs the statement under the cursor and moves to the next one, and ⇧⌘↩ runs the whole file. If a statement fails, the ones after it don't run.
- Each run opens its result in a new tab, in the same table as `View()`. The console only says how many rows there are. The result is also in R as `.Last.value` until you run something else.
- Open connections are in the **Environment** list. The filled circle marks the one SQL runs on. Click another circle to change it, or use the menu next to **Run**.
- A connection that is the only one is used straight away. When it closes, SQL doesn't move to another one until you choose it.
- With `simpler` loaded, its active connection and the one here are always the same.

The button next to **Environment**, or ⌃3, opens it in a tab. Unfold anything there for more: the server and tables of a connection, the columns of a dataset, the arguments of a function.

### Markdown

A Markdown file looks finished while you write it. The line with the cursor shows its plain text, and only that line. When you go to the console, the whole file looks finished.

- This covers headings, lists, tasks, quotes, tables, links, code and pictures. R and SQL code gets its colours.
- Click a checkbox to tick it. ⌘-click a link to open it, in your browser or as a tab here.
- Enter continues a list, and Tab moves an item under the one above it.
- Pictures show if they are in the project. Ones from the web show their description instead.
- R Markdown and Quarto files (`.Rmd`, `.qmd`) open the same way.

### Working on it

| Where | What |
| --- | --- |
| `src/r` | Reading and formatting R code. No dependencies, so it can be used elsewhere |
| `src/sql` | The same for SQL |
| `src/main` | The app itself: windows, files, and the R process |
| `src/renderer` | What you see |
| `resources/bridge.R` | Loaded into R so the app can read the environment, datasets and help, run SQL and export tables |

`npm start` runs the app without installing it, `npm run dev` reloads as you edit, `npm test` runs the quick tests, and `npm run test:app` drives the real app with a real R, which needs the DBI, RSQLite, readr and writexl packages.
