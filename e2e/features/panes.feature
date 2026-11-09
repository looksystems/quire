Feature: Panes, and getting back to them
  A window splits into panes, each with its own note, and comes back as it was
  when Quire is relaunched.

  Background:
    Given the "basic" vault
    And I open "Guide.md"

  Scenario: Splitting, opening a note in the new pane, and closing it
    When I choose "Split Right"
    Then there are 2 panes
    When I click "Other.md" in the sidebar
    Then pane 1 shows "Guide"
    And pane 2 shows "Other"
    When I choose "Close Pane or Tab"
    Then there is 1 pane
    And pane 1 shows "Guide"

  Scenario: Panes and their notes come back on relaunch
    When I choose "Split Down"
    And I click "Other.md" in the sidebar
    And I relaunch Quire
    Then there are 2 panes
    And pane 1 shows "Guide"
    And pane 2 shows "Other"

  Scenario: The editor and the preview of a note scroll together
    Given a long note "Long.md" with 30 sections
    And I open "Long.md"
    When I choose "Split Right"
    And I edit the note
    And I scroll the editor to "## Section 20"
    Then the preview shows "Section 20" at the top
    When I scroll the preview to "Section 8"
    Then the editor shows "## Section 8" at the top
