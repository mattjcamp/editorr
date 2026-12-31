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
- Web Stack
-- Code editing, highlighting, completion for HTML, CSS, TypeScript, Next.js
- Markdown
-- Formatted markdown viewing in the editor itself (you see the markdown when the cursor is on the line but the rest of the document appears formatted)

## Open Questions
- I am leaning towards building this in TypeScript and Next.js like we do in other projects. But I would not want it to run inside a browser but feel like a full app. Can these types of apps run on a system and use terminal commands etc?
