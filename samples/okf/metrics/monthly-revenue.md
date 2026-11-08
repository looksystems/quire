---
type: Metric
title: Monthly Revenue
description: Recognised revenue per calendar month, net of refunds and discounts.
tags: [finance, revenue, headline-metric]
resource: looker://larkspur/dashboards/revenue
generated: { by: human:maya, at: 2026-09-01T10:00:00Z }
verified:
  - { by: process:finance-nightly, at: 2026-11-07T02:00:00Z }
  - { by: human:maya, at: 2026-11-02T16:30:00+01:00 }
status: stable
stale_after: 2027-03-31T00:00:00Z
owner: finance-team
sources:
  - id: pricing-policy
    resource: /references/pricing-policy.md
    title: Pricing & Refund Policy (FY2026)
    author: human:jonas
    last_modified: 2026-08-15T00:00:00Z
  - id: stripe-docs
    resource: https://docs.stripe.com/revenue-recognition
    title: Stripe revenue recognition guide
    usage_count: 1200
usage_window: { from: 2026-10-01T00:00:00Z, to: 2026-10-31T00:00:00Z }
---

# Definition

Revenue for a month is the sum of [order](/tables/orders.md) totals placed in that month, minus refunds issued in the same month.[^pricing-policy] Subscription revenue is recognised on the billing date, not spread over the period.[^stripe-docs]

```
monthly_revenue(m) = Σ orders.total(m) − Σ refunds(m)
```

The sanctioned computation is [Monthly revenue SQL](/computations/monthly-revenue-sql.md). It replaces [Legacy Revenue](./legacy-revenue.md), which ignored refunds.

# Examples

| Month | Orders | Refunds | Revenue |
|---|---:|---:|---:|
| 2026-09 | 48,210 | 1,130 | 47,080 |
| 2026-10 | 51,995 | 905 | 51,090 |

[^pricing-policy]: Pricing & Refund Policy, section 4.
[^stripe-docs]: Stripe's guidance on billing-date recognition.
