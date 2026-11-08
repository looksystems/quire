Feature: The Problems list
  View › Problems (⇧⌘M) lists what's wrong in the open folder: broken links
  everywhere, and in OKF bundles concepts without a type, stale concepts, sources
  never cited, citations without a source, and index.md files that are missing or
  don't list everything. Each has a fix where one is obvious, undone with ⌘Z.

  Background:
    Given the "problems" vault
    And I open "links.md"

  Scenario: Every kind of problem is listed, with a count in the status bar
    When I open the problems list
    Then the problems list counts 14
    And the status bar shows 14 problems
    And the problems list shows "“churn note” → /churn.md: wrong path"
    And the problems list shows "“open question” → /questions.md: not found"
    And the problems list shows "Image chart.png: not found"
    And the problems list shows "No type"
    And the problems list shows "Stale since 1 Apr 2020"
    And the problems list shows "Source “unused” is never cited"
    And the problems list shows "[^ghost] cites no source or footnote"
    And the problems list shows "index.md in “problems” doesn’t list Links"
    And the problems list doesn't show "has no index.md"
    And "Image chart.png" has no fix
    And "Source “unused” is never cited" has no fix

  Scenario: A link with the wrong path is pointed at the note Quire found
    When I open the problems list
    Then the fix for "/churn.md: wrong path" is "Link to “metrics/churn.md”"
    When I fix "/churn.md: wrong path"
    Then "links.md" contains "[churn note](/metrics/churn.md)"
    And the problems list doesn't show "/churn.md"
    When I undo the last change to my files
    Then "links.md" contains "[churn note](/churn.md)"

  Scenario: A link to a note that isn't written yet creates it
    When I open the problems list
    And I fix "/questions.md: not found"
    Then "questions.md" exists
    And I see the note "questions"
    And the problems list doesn't show "/questions.md"

  Scenario: A concept without a type gets the type its neighbours have
    When I open the problems list
    Then the fix for "No type" is "Set Type to “Metric”"
    When I fix "No type"
    Then "metrics/churn.md" contains "type: Metric"
    And the problems list doesn't show "No type"

  Scenario: Re-verifying a stale concept moves stale_after on
    When I open the problems list
    And I fix "Stale since 1 Apr 2020"
    Then "metrics/stale.md" contains "{ by: human:tester, at: "
    And "metrics/stale.md" does not contain "stale_after: 2020-04-01"
    And the problems list doesn't show "Stale since"
    When I undo the last change to my files
    Then "metrics/stale.md" contains "stale_after: 2020-04-01"

  Scenario: An index.md that doesn't list everything is updated after a preview
    When I open the problems list
    And I fix "index.md in “problems” doesn’t list"
    Then the preview lists "index.md"
    When I apply the changes
    Then "index.md" contains "[Links](links.md)"
    And "index.md" contains "okf_version"
    And the problems list doesn't show "index.md in “problems”"

  Scenario: Folders without an index.md are listed when the setting is on, and get one
    Given the setting "problemsMissingIndex" is on
    When I open the problems list
    Then the problems list counts 15
    And I fix "“metrics” has no index.md"
    And I apply the changes
    Then "metrics/index.md" contains "[Churn](churn.md)"
    And the problems list doesn't show "“metrics” has no index.md"

  Scenario: Clicking a problem opens the note
    Given I open "metrics/revenue.md"
    When I open the problems list
    And I click the problem "Image chart.png"
    Then I see the note "Links"

  Scenario: Attested Computations are checked against their own definition
    When I open the problems list
    Then the problems list shows "region is used but not declared in parameters"
    And the problems list shows "Parameter “year” isn’t used by the computation"
    And the problems list shows "Executor /run.md not found"
    And the problems list shows "Attester attester.py not found"

  Scenario: A link to a heading that isn't there is pointed at the one meant
    When I open the problems list
    Then the problems list shows "#revenue-definition isn’t a heading in “revenue”"
    And the fix for "#revenue-definition isn’t a heading" is "Link to #definition"
    And "#Nowhere isn’t a heading" has no fix
    When I fix "#revenue-definition isn’t a heading"
    Then "links.md" contains "[revenue definition](/metrics/revenue.md#definition)"
    And the problems list doesn't show "#revenue-definition"

  Scenario: Notes nothing links to are listed when the setting is on
    Given the setting "problemsOrphans" is on
    When I open the problems list
    Then the problems list shows "No note links here"
    And the problems list counts 17

  Scenario: Unsaved edits count
    Given I open "metrics/revenue.md"
    When I open the problems list
    Then the problems list shows "Source “unused” is never cited"
    When I edit the note
    And I go to a new line at the end of the note
    And I type "Also see the old report.[^unused]"
    Then the problems list doesn't show "Source “unused” is never cited"
    And "metrics/revenue.md" does not contain "[^unused]"

  Scenario: Searching for notes with problems
    When I search for "has:problems"
    Then the results are "Broken SQL, Churn, Links, Old Metric, Revenue, problems"

  Scenario: Links to a note's own headings are checked too
    Given the vault has "self.md" with:
      """
      # Self

      ## Details

      See [[#Details]], [up](#self) and [down](#detail).
      """
    And I open "self.md"
    When I open the problems list
    Then the problems list shows "#detail isn’t a heading in this note"
    And the fix for "#detail isn’t a heading in this note" is "Link to #details"
    And the problems list doesn't show "#Details isn’t"
    And the problems list doesn't show "#self isn’t"
    When I fix "#detail isn’t a heading in this note"
    Then "self.md" contains "[down](#details)"
