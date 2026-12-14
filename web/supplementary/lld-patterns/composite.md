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
* Nothing stops a folder being added inside its own descendant, which creates a cycle and infinite recursion.

## How the example works

The folder holds two independent examples.

**`filesystem/`**

* `FileSystemItem` is the component interface with `get_size()`.
* `File` is a leaf with a name and a size.
* `Folder` is the composite: it keeps a list of items, offers `add_item()` and `remove_item()`, and its `get_size()` sums its children. Its `__str__` also calls `get_size()`, so printing a folder walks its subtree.
* `file_explorer_app.py` builds `Root` containing Documents, Pictures and Music, each with two files, prints each folder and reports a total of 21,504 bytes (1,024 + 2,048 + 3,072 + 4,096 + 5,120 + 6,144).

**`organization/`**

* `Employee` declares `show_details()` and `get_salary()`.
* `Developer` and `Designer` are leaves.
* `Manager` is the composite: it holds subordinates, prints itself and then each subordinate, and returns its own salary plus everyone below it — the payroll of that subtree.

Limitations: `organization/composite_demo.py` is empty upstream, so that half has classes but no runnable demo. The file-system demo prints each folder on its own line rather than walking the tree with indentation, so the nesting is not visible in the output.

## In interviews

* Design an in-memory file system (`mkdir`, `ls`, size of a directory).
* Organisation hierarchy and payroll, or a restaurant menu with nested sections.
* Shopping carts with bundles whose price is the sum of their items.
* **Common mistake:** sprinkling `isinstance(node, Folder)` checks through client code, which defeats the shared interface, or forgetting cycle protection.

## Related patterns

* [Decorator](supp:lld-patterns/decorator) — also recursive composition, but a decorator wraps exactly one child to add behaviour; a composite holds many children to aggregate them.
* [Iterator](supp:lld-patterns/iterator) — traverses composite trees; in Python a generator using `yield from` is the natural fit.
* [Visitor](supp:lld-patterns/visitor) — adds new operations over a composite tree without editing every node class.
* [Flyweight](supp:lld-patterns/flyweight) — leaves of large composite trees (such as characters in a document) are often shared flyweights.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Composite".
* [Composite — Refactoring.Guru](https://refactoring.guru/design-patterns/composite)
* [Composite pattern — Wikipedia](https://en.wikipedia.org/wiki/Composite_pattern)
