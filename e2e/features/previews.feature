Feature: Previewing notes from the sidebar
  Rows naming a note in the sidebar (files, search results, problems) preview it as a
  link in a note does: on hover, or in Quick Look with Space, following Settings ›
  Links › Link previews.

  Background:
    Given the "basic" vault
    And I open "Index.md"

  Scenario: Hovering a file previews it
    Given link previews are "hover"
    When I hover "Guide.md" in the sidebar
    Then a preview shows "Read this first."
    When I move the pointer away
    Then no preview shows

  Scenario: Space over a file opens it in Quick Look
    Given link previews are "quicklook"
    When I hover "Guide.md" in the sidebar
    Then no preview shows
    When I press "Space"
    Then Quick Look shows "Guide"

  Scenario: With previews off, nothing previews
    Given link previews are "off"
    When I hover "Guide.md" in the sidebar
    And I press "Space"
    Then no preview shows
    And Quick Look isn't open
