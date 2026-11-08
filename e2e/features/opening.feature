Feature: Opening a note or folder inside a bundle or repository
  A note opened from Finder starts on its own folder. When that folder is inside an
  OKF bundle or a git repository, Quire offers (in a banner) to open the whole thing,
  and remembers the answer.

  Scenario: A note from Finder offers its OKF bundle
    Given the "okf" vault
    When I open "metrics/churn-rate.md" from Finder
    Then the open folder is "metrics"
    And Quire offers "metrics is inside the OKF bundle okf"
    And I was not asked anything
    When I click "Open “okf”" in the offer
    Then the open folder is "."
    And nothing is offered
    And I see the note "Churn Rate"
    When I choose "Add Log Entry"
    Then "log.md" contains "[Churn Rate](/metrics/churn-rate.md)"
    And "metrics/log.md" does not exist

  Scenario: Not now keeps the folder, and isn't offered again in that window
    Given the "okf" vault
    When I open "metrics/churn-rate.md" from Finder
    And I click "Not now" in the offer
    Then nothing is offered
    When I open "metrics/churn-rate.md" from Finder
    Then nothing is offered
    And the open folder is "metrics"
    Given I start a new window
    When I open "metrics/churn-rate.md" from Finder
    Then Quire offers "metrics is inside the OKF bundle okf"

  Scenario: With only a folder of a bundle open, links and the log still work across the bundle
    Given the "okf" vault
    When I open "metrics/churn-rate.md" from Finder
    And I click "Not now" in the offer
    Then the open folder is "metrics"
    And the sidebar counts 4 notes
    And Quick Open lists "Monthly Revenue"
    And Quick Open doesn't list "Orders"
    When I choose "Add Log Entry"
    Then "log.md" contains "[Churn Rate](/metrics/churn-rate.md)"
    And "metrics/log.md" does not exist

  Scenario: Remembered answers can be forgotten in Settings
    Given the "okf" vault
    When I open "metrics/churn-rate.md" from Finder
    And I click "Open “okf”" in the offer
    When I open Settings
    Then Settings remembers "metrics opens okf"
    And Settings remembers "okf opens as it is"
    When I forget "metrics opens okf" in Settings
    Then Settings remembers "okf opens as it is"
    When I forget all folders in Settings
    Then Settings remembers no folders
    When I open "metrics/churn-rate.md" from Finder
    Then Quire offers "metrics is inside the OKF bundle okf"

  Scenario: The answer is remembered for the folder
    Given the "okf" vault
    When I open "metrics/churn-rate.md" from Finder
    And I click "Open “okf”" in the offer
    When I open "metrics/churn-rate.md" from Finder
    Then nothing is offered
    And the open folder is "."

  Scenario: Once the bundle has been opened, other folders in it open it too
    Given the "okf" vault
    When I open "metrics/churn-rate.md" from Finder
    And I click "Open “okf”" in the offer
    When I open "tables/orders.md" from Finder
    Then nothing is offered
    And the open folder is "."

  Scenario: Always opens the whole bundle from then on
    Given the "okf" vault
    When I open "metrics/churn-rate.md" from Finder
    And I click "Always" in the offer
    Then the open folder is "."
    When I open "tables/orders.md" from Finder
    Then nothing is offered
    And the open folder is "."

  Scenario: Never stops offering
    Given the "okf" vault
    When I open "metrics/churn-rate.md" from Finder
    And I click "Never" in the offer
    When I open "tables/orders.md" from Finder
    Then nothing is offered
    And the open folder is "tables"

  Scenario: A note from Finder offers its git repository
    Given the "basic" vault
    And the vault is a git repository
    When I open "sub/Deep.md" from Finder
    Then Quire offers "sub is inside the repository basic"
    When I click "Open “basic”" in the offer
    Then the open folder is "."

  Scenario: A note from Finder offers its Obsidian vault, and its links work once it's open
    Given the "basic" vault
    And the vault is an Obsidian vault
    And the vault has "sub/Today.md" with:
      """
      # Today

      See [[Other]].
      """
    When I open "sub/Today.md" from Finder
    Then Quire offers "sub is inside the Obsidian vault basic"
    And the link "Other" leads nowhere
    When I click "Open “basic”" in the offer
    Then the open folder is "."
    And the link "Other" works

  Scenario: A bundle inside a repository offers both
    Given the "okf" vault
    And the folder around the vault is a git repository
    When I open "metrics/churn-rate.md" from Finder
    Then Quire offers "inside the OKF bundle okf, in the repository"
    When I click "Open Bundle “okf”" in the offer
    Then the open folder is "."

  Scenario: A folder that isn't inside anything opens as it is
    Given the "basic" vault
    When I open "sub/Deep.md" from Finder
    Then nothing is offered
    And the open folder is "sub"

  Scenario: Opening the vault itself offers nothing
    Given the "okf" vault
    When I open "metrics/churn-rate.md"
    Then nothing is offered
    And the open folder is "."
