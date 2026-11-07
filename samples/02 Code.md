# Code

## TypeScript

```ts
interface User<T extends object = {}> {
  id: number
  name: string
  meta?: T
}

export async function fetchUser(id: number): Promise<User> {
  const res = await fetch(`/api/users/${id}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as User
}
```

## Rust

```rust
use std::collections::HashMap;

#[derive(Debug, Clone)]
struct Counter<'a> {
    words: HashMap<&'a str, usize>,
}

impl<'a> Counter<'a> {
    fn count(text: &'a str) -> Self {
        let mut words = HashMap::new();
        for w in text.split_whitespace() {
            *words.entry(w).or_insert(0) += 1;
        }
        Self { words }
    }
}
```

## Python

```python
from dataclasses import dataclass

@dataclass(frozen=True)
class Point:
    x: float
    y: float

    def __add__(self, other: "Point") -> "Point":
        return Point(self.x + other.x, self.y + other.y)

print(f"{Point(1, 2) + Point(3, 4)=}")
```

## Shell, diff, JSON, YAML, SQL

```bash
#!/usr/bin/env bash
set -euo pipefail
for f in *.md; do
  echo "Processing ${f%.md}" | tee -a log.txt
done
```

```diff
- const old = require('old')
+ import modern from 'modern'
  unchanged line
```

```json
{ "name": "quire", "version": "0.1.0", "nested": { "array": [1, 2, 3], "ok": true, "none": null } }
```

```yaml
app:
  name: Quire
  features: [tabs, diagrams, math]
```

```sql
SELECT u.name, COUNT(o.id) AS orders
FROM users u LEFT JOIN orders o ON o.user_id = u.id
WHERE u.created_at > NOW() - INTERVAL '30 days'
GROUP BY u.name HAVING COUNT(o.id) > 5;
```

## Swift, Go, Svelte, CSS

```swift
struct ContentView: View {
    @State private var count = 0
    var body: some View {
        Button("Tapped \(count) times") { count += 1 }
    }
}
```

```go
func main() {
	ch := make(chan int)
	go func() { ch <- 42 }()
	fmt.Println(<-ch)
}
```

```svelte
<script lang="ts">
  let count = $state(0)
</script>
<button onclick={() => count++}>{count}</button>
```

```css
.markdown-body :is(h1, h2) { letter-spacing: -0.02em; color: oklch(60% 0.2 250); }
```

## Edge cases

Unknown language (falls back to plain):

```klingon
nuqneH! Qapla'!
```

No language:

```
plain fenced block
    with indentation preserved
```

Indented code block:

    indented code
    second line

Very long line (should scroll horizontally):

```js
const veryLong = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";
```

Four backticks containing three:

````markdown
```js
console.log('inner fence')
```
````

Tilde fence with info string attributes:

~~~python {linenos=true}
print("tilde fence")
~~~
