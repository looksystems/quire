---
type: BigQuery Table
title: Customers
description: One row per customer account, including subscription state.
resource: bigquery://larkspur-prod.sales.customers
tags: [sales, subscriptions]
generated: { by: reference_agent/gemini-2.5-pro, at: 2026-05-01T08:00:00Z }
verified:
  - { by: process:schema-check, at: 2026-05-02T03:00:00Z }
stale_after: 2026-08-01T00:00:00Z
---

# Schema

| Column | Type | Description |
|---|---|---|
| `customer_id` | STRING | Primary key. Referenced by [orders](./orders.md). |
| `plan` | STRING | `none`, `monthly` or `annual`. |
| `cancelled_at` | TIMESTAMP | Null while subscribed. |

This concept is past its `stale_after` date and only machine-confirmed.
