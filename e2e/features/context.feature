@clipboard
Feature: Copying notes as context for an AI chat
  Edit › Copy Note and Linked Notes as Context and Copy Bundle as Context (and Copy
  Folder as Context on a folder) put notes on the clipboard as one document: a line
  saying what they are, then each note in <document> tags with its path.

  Background:
    Given the "okf" vault

  Scenario: A note and the notes it links to
    Given I open "metrics/churn-rate.md"
    When I choose "Copy Note and Linked Notes as Context"
    Then the clipboard holds 2 documents
    And the clipboard contains "Here are 2 notes from the OKF bundle “okf”: “Churn Rate” and the note it links to."
    And the first document is "metrics/churn-rate.md"
    And the clipboard contains "<source>tables/customers.md</source>"
    And the clipboard contains "type: Metric"
    And the message says "Copied 2 notes as context (about"

  Scenario: The pane's Copy button
    Given I open "metrics/churn-rate.md"
    When I choose "Copy Note and Linked Notes as Context" from the Copy button
    Then the clipboard holds 2 documents
    When I choose "Copy as Markdown" from the Copy button
    Then the clipboard contains "type: Metric"
    And the clipboard doesn't contain "<documents>"
    And the message says "Copied note as Markdown"

  Scenario: The whole bundle, its index.md first
    Given I open "metrics/churn-rate.md"
    When I choose "Copy Bundle as Context"
    Then the clipboard holds 15 documents
    And the first document is "index.md"
    And the clipboard contains "<source>computations/monthly-revenue-sql.md</source>"

  Scenario: One folder of the bundle, with paths from the bundle's top
    Given I open "index.md"
    When I copy the folder "metrics" as context
    Then the clipboard holds 4 documents
    And the clipboard contains "everything in “metrics”"
    And the first document is "metrics/index.md"
    And the clipboard doesn't contain "<source>tables/"

  Scenario: A note with no links
    Given I open "references/minimal.md"
    When I choose "Copy Note and Linked Notes as Context"
    Then the clipboard holds 1 document
    And the clipboard contains "Here is 1 note from the OKF bundle “okf”"

  Scenario: A note with the notes it links to and the notes linking to it
    Given I open "metrics/churn-rate.md"
    When I choose "Copy Note and Related Notes as Context"
    Then the clipboard contains "“Churn Rate” and the note it links to and the 2 notes linking to it"
    And the clipboard contains "<source>log.md</source>"
    And the clipboard contains "<source>metrics/index.md</source>"

  Scenario: Copying a lot asks first
    Given I open "metrics/churn-rate.md"
    And copying as context checks first above 500 tokens
    And I will answer "Cancel"
    When I choose "Copy Bundle as Context"
    Then I was asked "Copy 15 notes as context?"
    And the question said "more than many AI chats accept at once"
    And the clipboard doesn't contain "<documents>"
    Given I will answer "Copy Anyway"
    When I choose "Copy Bundle as Context"
    Then the clipboard holds 15 documents
