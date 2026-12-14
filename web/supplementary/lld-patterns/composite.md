# Composite Pattern

Composite is a **structural** pattern for tree structures in which clients should treat a single item and a group of items the same way. A folder's size is the total of its contents, and any of those contents may itself be a folder; Composite lets callers ask anything in the tree for `get_size()` without checking which kind of node they hold.

## Intent

Give leaves and containers one shared interface. Containers hold children typed as that interface and implement each operation by delegating to their children, so the recursion falls out naturally.

## When to use it

* Part–whole hierarchies: file systems, org charts, menus with submenus, UI widget trees, expression trees, product bundles.
* Clients should run the same operation (size, price, render, count) on one item or a whole subtree.

## When not to use it

* The data is not really recursive; a flat list with a group field may be simpler.
* There is an unavoidable design tension about `add()`/`remove()`. Put them on the shared interface (transparent, but leaves must reject them) or only on containers (safe, but clients sometimes need a type check). This example chooses safety.
* Naive recursion recomputes everything on every call, which hurts on large or deep trees; cache totals if needed.
* The pattern itself does not stop a folder being added inside its own descendant, which creates a cycle and infinite recursion; the container has to check.

## How the example works

The page shows upstream's example (`design-patterns/python/composite/`) followed by a corrected version written for this site, `composite.py`; this section walks through the corrected one, which holds two independent trees.

* `FileSystemItem` is the component, declaring `get_size()` and `lines(depth)`; `display()` prints the lines. `File` is a leaf.
* `Folder` is the composite: `add_item()` and `remove_item()` manage children, `get_size()` sums them, and `lines()` yields its own line and then `yield from item.lines(depth + 1)` for each child — the same call for a file or a sub-folder. `add_item()` raises `ValueError` if the item is the folder itself or already contains it (`contains()`), so no cycle can form.
* `Employee` is the second component, with a name, a salary, `get_salary()`, `details(depth)` and `show_details()`. `Developer` and `Designer` are leaves.
* `Manager` is the composite: `details()` lists subordinates one level deeper, `get_salary()` returns the payroll of its whole subtree, and `add_employee()` uses `manages()` to reject reporting cycles.
* The `__main__` demo builds upstream's Root tree (21,504 bytes) and a small org chart, prints both indented, and asserts the totals, the indentation and that cycles are rejected.

### The upstream example

Upstream splits these classes across `filesystem/` and `organization/`. `file_explorer_app.py` prints Root and each folder on its own line, so the nesting never shows; `organization/composite_demo.py` is empty, so the org-chart classes never run. Neither tree guards against cycles. See the "What changed" list under the corrected version for every fix.

## In interviews

* Design an in-memory file system (`mkdir`, `ls`, size of a directory).
* Organisation hierarchy and payroll, or a restaurant menu with nested sections.
* Shopping carts with bundles whose price is the sum of their items.
* **Common mistake:** sprinkling `isinstance(node, Folder)` checks through client code, which defeats the shared interface, or forgetting cycle protection.

## Related patterns

* [Decorator](supp:lld-patterns/decorator) — also recursive composition, but a decorator wraps exactly one child to add behaviour; a composite holds many children to aggregate them.
* [Iterator](supp:lld-patterns/iterator) — traverses composite trees; in Python a generator using `yield from` is the natural fit, as `lines()` in `composite.py` shows.
* [Visitor](supp:lld-patterns/visitor) — adds new operations over a composite tree without editing every node class.
* [Flyweight](supp:lld-patterns/flyweight) — leaves of large composite trees (such as characters in a document) are often shared flyweights.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Composite".
* [Composite — Refactoring.Guru](https://refactoring.guru/design-patterns/composite)
* [Composite pattern — Wikipedia](https://en.wikipedia.org/wiki/Composite_pattern)
* [Yield expressions (including `yield from`), Python documentation](https://docs.python.org/3/reference/expressions.html#yield-expressions)
