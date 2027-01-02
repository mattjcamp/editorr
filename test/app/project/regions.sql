-- Orders in each region
SELECT
  r.region
  , COUNT(*) AS orders
  , SUM(s.amount) AS total
FROM sales s
JOIN regions r ON r.id = s.region_id
WHERE s.year = 2026
GROUP BY r.region;

CREATE TABLE big_orders AS
SELECT *
FROM sales
WHERE amount > 4000;

SELECT *
FROM big_orders
