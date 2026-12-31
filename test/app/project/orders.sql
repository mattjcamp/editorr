-- Orders by region
select r.region, count(*) as orders, sum(case when s.amount > 100 then 1 else 0 end) as large, 'from' as source
from sales s join regions r on r.id = s.region_id
where s.year = {year} and s.amount > 0 group by r.region order by orders desc;
