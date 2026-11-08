---
type: Attested Computation
title: Broken SQL
runtime: bigquery
parameters:
  - { name: year, type: integer, required: true }
executor:
  resource: /run.md
  receipt: [job_id, executed_sql, result]
attester:
  resource: attester.py
---

# Computation

```sql
SELECT 1 WHERE region = @region
```
