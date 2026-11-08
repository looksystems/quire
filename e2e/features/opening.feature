Feature: Opening a note or folder inside a bundle or repository
  A note opened from Finder starts on its own folder. When that folder is inside an
  OKF bundle or a git repository, Quire offers to open the whole thing instead, and
  remembers the answer.

  Scenario: A note from Finder offers its OKF bundle
    Given the "okf" vault
    And I will answer "Open “okf”"
    When I open "metrics/churn-rate.md" from Finder
    Then I was asked "Open the whole bundle?"
    And the question said "“metrics” is inside the OKF bundle “okf”"
    And the open folder is "."
    When I choose "Add Log Entry"
    Then "log.md" contains "[Churn Rate](/metrics/churn-rate.md)"
    And "metrics/log.md" does not exist

  Scenario: Keeping just the note's folder, and not being asked again
    Given the "okf" vault
    And I will answer "Open “metrics” Only"
    When I open "metrics/churn-rate.md" from Finder
    Then the open folder is "metrics"
    When I open "metrics/churn-rate.md" from Finder
    Then I was not asked anything
    And the open folder is "metrics"

  Scenario: A note from Finder offers its git repository
    Given the "basic" vault
    And the vault is a git repository
    And I will answer "Open “basic”"
    When I open "sub/Deep.md" from Finder
    Then I was asked "Open the whole repository?"
    And the open folder is "."

  Scenario: A bundle inside a repository offers both
    Given the "okf" vault
    And the folder around the vault is a git repository
    And I will answer "No"
    When I open "metrics/churn-rate.md" from Finder
    Then I was asked "Open a larger folder?"
    And the question said "in the repository"
    And the open folder is ".."

  Scenario: A folder that isn't inside anything opens as it is
    Given the "basic" vault
    When I open "sub/Deep.md" from Finder
    Then I was not asked anything
    And the open folder is "sub"

  Scenario: Opening the vault itself doesn't ask
    Given the "okf" vault
    When I open "metrics/churn-rate.md"
    Then I was not asked anything
    And the open folder is "."
