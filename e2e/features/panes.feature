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
