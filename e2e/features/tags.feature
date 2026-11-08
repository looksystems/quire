Feature: Renaming tags
  A tag can be renamed in every note — inline, nested and in front matter.

  Scenario: Renaming a tag everywhere, then undoing it
    Given the "basic" vault
    And I open "Index.md"
    And I will answer "Rename"
    When I rename the tag "project" to "work"
    Then "Index.md" contains "#work #work/sub"
    And "Other.md" contains "tags: [work]"
    And "Other.md" contains "Body #work here"
    When I undo the last change to my files
    Then "Index.md" contains "#project #project/sub"
