Feature: Editing notes
  Notes are edited in place. Saving is manual (⌘S) unless autosave is on, and
  Quire asks before unsaved changes would be lost.

  Background:
    Given the "basic" vault
    And I open "Guide.md"

  Scenario: Edits stay unsaved until I save
    When I edit the note
    And I go to a new line at the end of the note
    And I type "A new line."
    Then the note shows as unsaved
    And "Guide.md" does not contain "A new line."
    When I choose "Save"
    Then the note shows as saved
    And "Guide.md" contains "A new line."

  Scenario: Leaving a note with unsaved changes asks first
    When I edit the note
    And I go to a new line at the end of the note
    And I type "Unsaved words"
    And I will answer "Don’t Save"
    And I click "Index.md" in the sidebar
    Then I was asked "Do you want to save the changes you made to “Guide”?"
    And I see the note "Index"
    And "Guide.md" does not contain "Unsaved words"

  Scenario: Saving when leaving
    When I edit the note
    And I go to a new line at the end of the note
    And I type "Kept words"
    And I will answer "Save"
    And I click "Index.md" in the sidebar
    Then I see the note "Index"
    And "Guide.md" contains "Kept words"

  Scenario: Cancelling stays on the note
    When I edit the note
    And I go to a new line at the end of the note
    And I type "Still here"
    And I will answer "Cancel"
    And I click "Index.md" in the sidebar
    Then I see the note "Guide"
    And the note in the editor contains "Still here"

  Scenario: Formatting shortcuts
    When I edit the note
    And I select "Use it daily" in the editor
    And I press "Meta+b"
    Then the current line is "**Use it daily**."
    When I press "Meta+i"
    Then the current line is "***Use it daily***."

  Scenario: Completing a wikilink to a note
    When I edit the note
    And I go to a new line at the end of the note
    And I type "See [[Dee"
    Then the suggestions include "Deep"
    When I pick the suggestion "Deep"
    Then the current line is "See [[Deep]]"

  Scenario: Completing a heading in another note
    Given I open "Index.md"
    When I edit the note
    And I go to a new line at the end of the note
    And I type "[[Guide#Us"
    When I pick the suggestion "Usage"
    Then the current line is "[[Guide#Usage]]"

  Scenario: A note changed by another app shows the new text
    When another app changes "Guide.md" to "# Guide\n\nRewritten elsewhere."
    Then the page shows "Rewritten elsewhere."

  Scenario: Unsaved edits survive a change by another app
    When I edit the note
    And I go to the end of the note
    And I type " Mine."
    And another app changes "Guide.md" to "# Guide\n\nRewritten elsewhere."
    Then the note in the editor contains "Mine."
    And the page warns "was changed by another app"
    And the note shows as unsaved
