Feature: Renaming, moving and deleting
  Links keep working when notes move, Quire asks before changing more than one
  file, and ⌘Z undoes it.

  Background:
    Given the "basic" vault
    And I open "Index.md"

  Scenario: Renaming a note offers to update links to it
    Given I will answer "Rename and Update Links"
    When I rename "Guide.md" to "Handbook"
    Then I was asked "Rename “Guide” to “Handbook”?"
    And "Handbook.md" exists
    And "Index.md" contains "[[Handbook#Getting Started|start here]]"
    And "Index.md" contains "[the guide](Handbook.md#usage)"
    And "Other.md" contains "[[Handbook]]"

  Scenario: Renaming without updating links
    Given I will answer "Rename Only"
    When I rename "Guide.md" to "Handbook"
    Then "Handbook.md" exists
    And "Index.md" contains "[[Guide#Getting Started|start here]]"

  Scenario: Cancelling a rename leaves everything as it was
    Given I will answer "Cancel"
    When I rename "Guide.md" to "Handbook"
    Then "Guide.md" exists
    And "Handbook.md" does not exist

  Scenario: Moving a note keeps its relative links working
    Given I will answer "Move and Update Links"
    When I move "Index.md" into "sub"
    Then I was asked "Move “Index” to “sub”?"
    Then "sub/Index.md" contains "[the guide](../Guide.md#usage)"
    And "sub/Deep.md" contains "[back](Index.md)"

  Scenario: Dragging a note onto a folder in the sidebar moves it
    When I drag "Other.md" onto the folder "sub"
    Then "sub/Other.md" exists
    And "Other.md" does not exist

  Scenario: Undoing a rename puts the file and its links back
    Given I will answer "Rename and Update Links"
    When I rename "Guide.md" to "Handbook"
    And I undo the last change to my files
    Then "Guide.md" exists
    And "Index.md" contains "[[Guide#Getting Started|start here]]"
    When I redo the last change to my files
    Then "Handbook.md" exists
    And "Guide.md" does not exist
    And "Index.md" contains "[[Handbook#Getting Started|start here]]"

  Scenario: Trashing a note that others link to asks first
    Given I will answer "Move to Trash"
    When I move "Guide.md" to the Trash
    Then I was asked "Move “Guide” to the Trash?"
    And the question said "other notes link to it"
    And "Guide.md" does not exist
    When I undo the last change to my files
    Then "Guide.md" exists
    When I redo the last change to my files
    Then "Guide.md" does not exist
