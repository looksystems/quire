Feature: Page width
  The text column can be narrow, medium, wide or as wide as the pane.

  Scenario Outline: Presets
    Given the "basic" vault
    And I open "Guide.md"
    When I choose "Page Width: <preset>"
    Then the text column is <px>px wide

    Examples:
      | preset | px   |
      | Narrow | 640  |
      | Medium | 780  |
      | Wide   | 1040 |

  Scenario: Full width, and back
    Given the "basic" vault
    And I open "Guide.md"
    When I choose "Page Width: Wide"
    And I choose "Toggle Full Width"
    Then the text column fills the pane
    When I choose "Toggle Full Width"
    Then the text column is 1040px wide
