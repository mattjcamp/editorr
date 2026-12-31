# Sales by region
sales <- data.frame(year = rep(2024:2026, each = 400), region = rep(c("North", "South", "East", NA), 300), amount = round(seq(10, 5000, length.out = 1200), 2))

totals <- sales |> subset(year == 2026) |> with(tapply(amount, region, sum))

add <- function(a, b) {
  total <- a + b
  total
}

View(sales)
