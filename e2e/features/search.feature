Feature: Filtering by front matter
  Everything a concept's card shows can be searched, and chips combine with
  ⌘ (and), ⇧ (or) and ⌥ (exclude).

  Background:
    Given the "okf" vault
    And I open "metrics/monthly-revenue.md"
    And I open the search panel

  Scenario: Clicking a chip shows just that
    When I click the "Metric" chip
    Then the search query is "type:Metric"
    And the results are "Churn Rate, Legacy Revenue, Monthly Revenue"

  Scenario: Combining chips with modifier keys
    When I click the "Metric" chip
    And I ⇧-click the "Playbook" chip
    And I ⌥-click the "Stale" chip
    And I ⌘-click the "#finance" chip
    Then the search query is "type:Metric OR type:Playbook -is:stale #finance"
    And the results are "Monthly Revenue, Issuing a refund"
    And the "Metric" chip is applied
    And the "Stale" chip is excluded

  Scenario: Modifier-clicking an applied chip removes it
    When I click the "Metric" chip
    And I ⌘-click the "Draft" chip
    Then the search finds 1 note
    When I ⌘-click the "Draft" chip
    Then the search query is "type:Metric"

  Scenario Outline: Searching by status and trust
    When I search for "<query>"
    Then the results are "<notes>"

    Examples:
      | query                         | notes                                                         |
      | trust:human-reviewed          | Monthly revenue SQL, Monthly Revenue, Orders                  |
      | status:none                   | Issuing a refund, minimal, Pricing & Refund Policy (FY2026), Run on BigQuery, Customers, Orders |
      | is:stale                      | Legacy Revenue, Customers                                     |
      | type:Metric -status:deprecated | Churn Rate, Monthly Revenue                                  |
      | by:maya                       | Monthly revenue SQL, Monthly Revenue                          |

  Scenario: A pill on the card searches for what it shows
    When I click the "Human-reviewed" pill on the card
    Then the search query is "trust:human-reviewed"
    And the search finds 3 notes
