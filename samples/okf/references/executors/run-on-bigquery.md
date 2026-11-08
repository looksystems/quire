---
type: Executor
title: Run on BigQuery
description: How a runner executes a BigQuery computation and what it hands back.
runtime: bigquery
---

# Steps

1. Bind each declared parameter as a BigQuery named parameter (`@month`), never by editing the SQL.
2. Run the job with the `larkspur-analytics` service account.
3. Return a receipt with the `job_id`, the `executed_sql` BigQuery reports for the job, and the `result` rows.
