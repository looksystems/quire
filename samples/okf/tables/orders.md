---
type: BigQuery Table
title: Orders
description: One row per completed order.
resource: bigquery://larkspur-prod.sales.orders
tags: [sales, orders]
generated: { by: reference_agent/gemini-2.5-pro, at: 2026-09-01T08:00:00Z }
verified:
  - { by: human:jonas, at: 2026-09-03T11:00:00Z }
stale_after: 2027-01-31T00:00:00Z
---

# Schema

| Column | Type | Description |
|---|---|---|
| `order_id` | STRING | Primary key. |
| `customer_id` | STRING | FK to [customers](/tables/customers.md). |
| `placed_at` | TIMESTAMP | When the order was paid. |
| `total` | NUMERIC | Order total in GBP, after discounts. |

# Examples

```sql
SELECT DATE_TRUNC(placed_at, MONTH) AS month, SUM(total)
FROM `larkspur-prod.sales.orders`
GROUP BY month
```
