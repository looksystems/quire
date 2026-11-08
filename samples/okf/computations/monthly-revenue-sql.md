---
type: Attested Computation
title: Monthly revenue SQL
description: Sanctioned SQL producing Monthly Revenue for one calendar month.
tags: [finance, revenue, attested]
runtime: bigquery
parameters:
  - { name: month, type: date, required: true }
executor:
  resource: /references/executors/run-on-bigquery.md
  receipt: [job_id, executed_sql, result]
attester:
  resource: ../references/attesters/sql_equality.py
generated: { by: human:maya, at: 2026-09-01T10:00:00Z }
verified:
  - { by: human:maya, at: 2026-09-02T10:00:00Z }
status: stable
---

Computes [Monthly Revenue](/metrics/monthly-revenue.md) from [orders](/tables/orders.md).

# Computation

```sql
SELECT SUM(o.total) - COALESCE(SUM(r.amount), 0) AS revenue
FROM `larkspur-prod.sales.orders` o
LEFT JOIN `larkspur-prod.sales.refunds` r USING (order_id)
WHERE DATE_TRUNC(o.placed_at, MONTH) = @month
```
