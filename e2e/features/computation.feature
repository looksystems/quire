Feature: Attested Computations
  A concept of type Attested Computation (OKF §10) shows a panel under its card: the
  runtime, its parameters to fill in and copy the computation with, how it's run and
  checked, and a place to check a receipt from a run.

  Background:
    Given the "okf" vault
    And I open "computations/monthly-revenue-sql.md"

  Scenario: The panel shows how the computation is run and checked
    Then the computation panel shows "BigQuery"
    And the computation panel shows "@month"
    And the computation panel shows "Run with run-on-bigquery.md"
    And the computation panel shows "returns job_id, executed_sql, result"
    And the computation panel shows "Checked by sql_equality.py"
    And the properties don't show "runtime"

  @clipboard
  Scenario: Copying the computation with its parameters filled in
    Then I can't copy the computation yet
    When I set the parameter "month" to "01/03/2026"
    Then I can't copy the computation yet
    When I set the parameter "month" to "2026-03-01"
    And I copy the computation
    Then the clipboard contains "WHERE DATE_TRUNC(o.placed_at, MONTH) = DATE '2026-03-01'"
    And the clipboard doesn't contain "@month"

  Scenario: A receipt from a run of this computation checks out
    When I check the receipt with the value "48,210":
      """
      { "job_id": "bq-1", "result": [{ "revenue": 48210 }],
        "executed_sql": "select sum(o.total) - coalesce(sum(r.amount), 0) as revenue from `larkspur-prod.sales.orders` o left join `larkspur-prod.sales.refunds` r using (order_id) where date_trunc(o.placed_at, month) = @month -- run by the agent" }
      """
    Then the verdict is "The receipt checks out"
    And the verdict says "The SQL that ran is this computation"
    And the verdict says "The value matches the receipt’s result"

  Scenario: A receipt for different SQL, or another value, doesn't
    When I check the receipt with the value "50000":
      """
      { "job_id": "bq-2", "result": [{ "revenue": 48210 }],
        "executed_sql": "SELECT SUM(o.total) AS revenue FROM `larkspur-prod.sales.orders` o WHERE DATE_TRUNC(o.placed_at, MONTH) = @month" }
      """
    Then the verdict is "Don’t trust this result"
    And the verdict says "The SQL that ran isn’t this computation"
    And the verdict says "The value doesn’t match the receipt’s result"

  Scenario: A receipt missing a field the executor returns
    When I check the receipt:
      """
      { "executed_sql": "SELECT 1" }
      """
    Then the verdict is "Don’t trust this result"
    And the verdict says "Missing job_id, result"

  Scenario: The executor opens from the panel
    When I click "run-on-bigquery.md" in the computation panel
    Then I see the note "Run on BigQuery"

  Scenario: A receipt for the SQL with the values filled in, and the values it ran with
    When I set the parameter "month" to "2026-03-01"
    And I check the receipt:
      """
      { "job_id": "bq-3", "result": [{ "revenue": 1 }], "parameters": { "month": "2026-03-01" },
        "executed_sql": "SELECT SUM(o.total) - COALESCE(SUM(r.amount), 0) AS revenue FROM `larkspur-prod.sales.orders` o LEFT JOIN `larkspur-prod.sales.refunds` r USING (order_id) WHERE DATE_TRUNC(o.placed_at, MONTH) = DATE '2026-03-01'" }
      """
    Then the verdict is "The receipt checks out"
    And the verdict says "The SQL that ran is this computation, with your values"
    And the verdict says "The run used your values"

  Scenario: A run with other values doesn't check out
    When I set the parameter "month" to "2026-03-01"
    And I check the receipt:
      """
      { "job_id": "bq-4", "result": [], "parameters": { "month": "2025-12-01" },
        "executed_sql": "SELECT SUM(o.total) - COALESCE(SUM(r.amount), 0) AS revenue FROM `larkspur-prod.sales.orders` o LEFT JOIN `larkspur-prod.sales.refunds` r USING (order_id) WHERE DATE_TRUNC(o.placed_at, MONTH) = @month" }
      """
    Then the verdict is "Don’t trust this result"
    And the verdict says "The run used other values for month"
