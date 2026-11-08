Feature: Renamed headings
  Saving a note whose headings were renamed offers to update links to them —
  in other notes and in the note itself.

  Scenario: Renaming a heading updates wikilinks and anchors
    Given the "basic" vault
    And I open "Guide.md"
    And I will answer "Update Links"
    When I edit the note
    And I replace "## Getting Started" with "## Quick Start" in the editor
    And I choose "Save"
    Then I was asked "Update links to “Quick Start”?"
    And "Index.md" contains "[[Guide#Quick Start|start here]]"
    And "Guide.md" contains "See [[#Quick Start]]."

  Scenario: Declining leaves the links alone
    Given the "basic" vault
    And I open "Guide.md"
    And I will answer "Don’t Update"
    When I edit the note
    And I replace "## Usage" with "## Daily use" in the editor
    And I choose "Save"
    Then "Index.md" contains "[the guide](Guide.md#usage)"
