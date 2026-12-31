# Sales review

Orders grew in **most regions**, with a *small* dip in `South`. See the [R script](analysis.R) or the [R website](https://www.r-project.org).

## What to check

- Missing regions
  - Ask the *data team*
  - Then fix them, which takes a longer line of text so that it has to wrap around to the next line and shows where it starts
- [ ] Update the totals
- [x] Load the data

1. Read the file
2. Clean it

> Amounts are in **dollars**,
> before tax.

| Region | Orders | Notes |
| --- | ---: | --- |
| North | 300 | Best *so far* |
| South | 280 | |
| East | 310 | New `team` |

```r
sales %>%
  filter(year == 2026)
```

---

![Orders by month](plots/orders.svg)

The end.
