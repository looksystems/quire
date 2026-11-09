Feature: Open Knowledge Format concepts
  Concepts show a card, and can be created, verified and logged from File › Concept.

  Background:
    Given the "okf" vault

  Scenario: A concept's card
    Given I open "tables/customers.md"
    Then the card shows "BigQuery Table"
    And the card shows "Machine-confirmed"
    And the card shows "Stale since 1 Aug 2026"
    And the card shows "Customers"

  Scenario: A concept with only a type is titled from its file name
    Given I open "references/minimal.md"
    Then the card shows "Minimal"
    And the card shows "Unverified"

  Scenario: Marking a concept verified and stable
    Given I open "metrics/churn-rate.md"
    When I choose "Mark Verified"
    And I choose "Mark Stable"
    Then "metrics/churn-rate.md" contains "  - { by: human:tester, at: "
    And "metrics/churn-rate.md" contains "status: stable"
    And the card shows "Human-reviewed"
    When I undo the last change to my files
    Then "metrics/churn-rate.md" contains "status: draft"
    When I redo the last change to my files
    Then "metrics/churn-rate.md" contains "status: stable"

  Scenario: Adding a log entry for a concept
    Given I open "metrics/churn-rate.md"
    When I choose "Add Log Entry"
    Then I see the note "log"
    And "log.md" contains "* **Update**: [Churn Rate](/metrics/churn-rate.md)"

  Scenario: Creating a concept
    Given I open "metrics/monthly-revenue.md"
    When I create a concept:
      | type        | Metric                         |
      | title       | Average Order Value            |
      | description | Mean order total per month.    |
      | tags        | finance, orders                |
    Then "metrics/average-order-value.md" contains:
      """
      type: Metric
      title: Average Order Value
      description: Mean order total per month.
      tags: [finance, orders]
      """
    And "metrics/average-order-value.md" contains "status: draft"

  Scenario: Updating index.md files after a preview
    Given I open "metrics/monthly-revenue.md"
    When I choose "Update index.md Files…"
    Then the preview lists "playbooks/index.md"
    When I apply the changes
    Then "playbooks/index.md" contains "* [Issuing a refund](refunds.md) - Steps for support staff"
    And "index.md" contains "okf_version"
    And "index.md" contains "A small, fictional"

  Scenario: Wikilink completion inserts Markdown links in a bundle
    Given I open "playbooks/refunds.md"
    When I edit the note
    And I go to a new line at the end of the note
    And I type "[[Orde"
    And I pick the suggestion "Orders"
    Then the current line is "[Orders](/tables/orders.md)"
