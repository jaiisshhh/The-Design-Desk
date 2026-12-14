"""Corrected version of the Composite example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/composite/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- organization/composite_demo.py is empty upstream; this file adds the missing org-chart demo
  (a manager with a nested team lead) and checks the payroll of every subtree.
- The file-system demo printed Root, Documents, Pictures and Music as a flat list, so the
  nesting was invisible; Folder.display() now walks the tree recursively with indentation.
- Manager.show_details() printed subordinates without indentation, so a manager under a
  manager looked like a peer; it now indents each level of the hierarchy.
- Both trees build their output as lines (lines() / details()) and only print at the edge,
  so the demo can assert on the rendered tree.
- Folder.add_item() and Manager.add_employee() reject adding a node to itself or to one of its
  own descendants; upstream allowed it, and the next get_size()/get_salary() recursed until Python raised RecursionError.
- The name/salary/show_details code that Developer, Designer and Manager each repeated now
  lives once in Employee (and File/Folder share their name through FileSystemItem).
- Salaries are printed as $85,000 instead of upstream's float formatting ($85000.0).
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Iterator

INDENT = "  "


# --- File system ---------------------------------------------------------------------------

class FileSystemItem(ABC):
    """Component: what files and folders have in common."""

    def __init__(self, name: str) -> None:
        self.name = name

    @abstractmethod
    def get_size(self) -> int: ...

    @abstractmethod
    def lines(self, depth: int = 0) -> Iterator[str]:
        """Yield this item (and anything below it) as indented text lines."""

    def display(self) -> None:
        for line in self.lines():
            print(line)


class File(FileSystemItem):
    """Leaf."""

    def __init__(self, name: str, size: int) -> None:
        super().__init__(name)
        self.size = size

    def get_size(self) -> int:
        return self.size

    def lines(self, depth: int = 0) -> Iterator[str]:
        yield f"{INDENT * depth}{self}"

    def __str__(self) -> str:
        return f"File: {self.name} ({self.size} bytes)"


class Folder(FileSystemItem):
    """Composite: holds children typed as the component, and delegates to them."""

    def __init__(self, name: str) -> None:
        super().__init__(name)
        self.items: list[FileSystemItem] = []

    def add_item(self, item: FileSystemItem) -> None:
        if item is self or (isinstance(item, Folder) and item.contains(self)):
            raise ValueError(f"adding {item.name!r} to {self.name!r} would create a cycle")
        self.items.append(item)

    def remove_item(self, item: FileSystemItem) -> None:
        self.items.remove(item)

    def contains(self, target: FileSystemItem) -> bool:
        """True if target is anywhere below this folder."""
        return any(
            child is target or (isinstance(child, Folder) and child.contains(target))
            for child in self.items
        )

    def get_size(self) -> int:
        return sum(item.get_size() for item in self.items)

    def lines(self, depth: int = 0) -> Iterator[str]:
        yield f"{INDENT * depth}{self}"
        for item in self.items:
            yield from item.lines(depth + 1)  # same call for a file or a sub-folder

    def __str__(self) -> str:
        return f"Folder: {self.name} ({self.get_size()} bytes)"


# --- Organization --------------------------------------------------------------------------

class Employee(ABC):
    """Component: what individual contributors and managers have in common."""

    role = "Employee"

    def __init__(self, name: str, salary: float) -> None:
        self.name = name
        self.salary = salary

    @abstractmethod
    def get_salary(self) -> float:
        """Total payroll of this node's subtree."""

    def details(self, depth: int = 0) -> Iterator[str]:
        yield f"{INDENT * depth}{self.role}: {self.name}, Salary: ${self.salary:,.0f}"

    def show_details(self) -> None:
        for line in self.details():
            print(line)


class Developer(Employee):
    role = "Developer"

    def get_salary(self) -> float:
        return self.salary


class Designer(Employee):
    role = "Designer"

    def get_salary(self) -> float:
        return self.salary


class Manager(Employee):
    role = "Manager"

    def __init__(self, name: str, salary: float) -> None:
        super().__init__(name, salary)
        self.subordinates: list[Employee] = []

    def add_employee(self, employee: Employee) -> None:
        if employee is self or (isinstance(employee, Manager) and employee.manages(self)):
            raise ValueError(f"{employee.name} cannot report to {self.name}: cycle")
        self.subordinates.append(employee)

    def remove_employee(self, employee: Employee) -> None:
        self.subordinates.remove(employee)

    def manages(self, target: Employee) -> bool:
        """True if target reports to this manager, directly or indirectly."""
        return any(
            e is target or (isinstance(e, Manager) and e.manages(target))
            for e in self.subordinates
        )

    def details(self, depth: int = 0) -> Iterator[str]:
        yield from super().details(depth)
        for employee in self.subordinates:
            yield from employee.details(depth + 1)

    def get_salary(self) -> float:
        return self.salary + sum(e.get_salary() for e in self.subordinates)


# --- Demos ---------------------------------------------------------------------------------

def file_explorer_demo() -> Folder:
    root = Folder("Root")
    documents, pictures, music = Folder("Documents"), Folder("Pictures"), Folder("Music")

    documents.add_item(File("report.txt", 1024))
    documents.add_item(File("presentation.pptx", 2048))
    pictures.add_item(File("vacation.jpg", 3072))
    pictures.add_item(File("family.png", 4096))
    music.add_item(File("song1.mp3", 5120))
    music.add_item(File("song2.mp3", 6144))

    for folder in (documents, pictures, music):
        root.add_item(folder)

    print("File System Structure:")
    root.display()
    print(f"Total Size: {root.get_size()} bytes")
    return root


def organization_demo() -> Manager:
    ceo = Manager("Alice", 200_000)
    lead = Manager("Bob", 150_000)
    lead.add_employee(Developer("Carol", 120_000))
    lead.add_employee(Developer("Dan", 110_000))
    ceo.add_employee(lead)
    ceo.add_employee(Designer("Eve", 100_000))

    print("\nOrganization:")
    ceo.show_details()
    print(f"Total payroll: ${ceo.get_salary():,.0f}")
    return ceo


if __name__ == "__main__":
    root = file_explorer_demo()
    tree = list(root.lines())

    assert root.get_size() == 21_504
    assert tree[0] == "Folder: Root (21504 bytes)"
    assert tree[1] == "  Folder: Documents (3072 bytes)"
    assert tree[2] == "    File: report.txt (1024 bytes)"  # files sit one level deeper
    assert len(tree) == 1 + 3 + 6  # every node appears exactly once

    documents = root.items[0]
    assert isinstance(documents, Folder)
    for bad_child in (root, documents):  # itself, or an ancestor of the target
        try:
            documents.add_item(bad_child)
        except ValueError:
            pass
        else:
            raise AssertionError("cycle was not rejected")
    assert root.get_size() == 21_504  # still finite

    ceo = organization_demo()
    lead = ceo.subordinates[0]
    assert isinstance(lead, Manager)
    assert ceo.get_salary() == 680_000
    assert lead.get_salary() == 380_000  # payroll of a subtree
    org = list(ceo.details())
    assert org[0] == "Manager: Alice, Salary: $200,000"
    assert org[2] == "    Developer: Carol, Salary: $120,000"  # nested under Bob, not beside him
    try:
        lead.add_employee(ceo)
    except ValueError:
        pass
    else:
        raise AssertionError("reporting cycle was not rejected")

    print("\nAll composite checks passed.")
