"""Corrected version of the Mediator example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/mediator/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- Upstream ui_component.py and ui_mediator.py import each other at module level, a circular
  import that makes the package fail with an ImportError; here both live in one module and
  UIMediator refers to UIComponent only through a (postponed) type annotation.
- Upstream mediator_app.py, the intended demo, is empty; the __main__ block below is the demo.
- The login button started enabled, so it could be clicked before anything was typed; the
  mediator now applies its rule ("enabled only when both fields have text") as soon as a
  component is registered, so the button starts disabled.
- Status messages are plain ASCII (upstream used emoji), so printing them cannot fail on a
  console with a legacy encoding.
"""

from __future__ import annotations

from abc import ABC, abstractmethod


class UIMediator(ABC):
    @abstractmethod
    def component_changed(self, component: UIComponent) -> None:
        """A colleague reports that something about it changed."""


class UIComponent(ABC):
    """Colleague base class: knows only its mediator, never the other components."""

    def __init__(self, mediator: UIMediator) -> None:
        self.mediator = mediator

    def notify_mediator(self) -> None:
        self.mediator.component_changed(self)


class TextField(UIComponent):
    def __init__(self, mediator: UIMediator) -> None:
        super().__init__(mediator)
        self._text = ""
        self._enabled = True

    @property
    def text(self) -> str:
        return self._text

    @text.setter
    def text(self, value: str) -> None:
        self._text = value
        self.notify_mediator()

    @property
    def enabled(self) -> bool:
        return self._enabled

    @enabled.setter
    def enabled(self, value: bool) -> None:
        self._enabled = value


class Button(UIComponent):
    def __init__(self, mediator: UIMediator) -> None:
        super().__init__(mediator)
        self._enabled = True

    @property
    def enabled(self) -> bool:
        return self._enabled

    @enabled.setter
    def enabled(self, value: bool) -> None:
        self._enabled = value

    def click(self) -> None:
        if self._enabled:
            self.notify_mediator()


class Label(UIComponent):
    def __init__(self, mediator: UIMediator) -> None:
        super().__init__(mediator)
        self._text = ""

    @property
    def text(self) -> str:
        return self._text

    @text.setter
    def text(self, value: str) -> None:
        self._text = value


class FormMediator(UIMediator):
    """Holds every coordination rule of the login form."""

    def __init__(self) -> None:
        self.username_field: TextField | None = None
        self.password_field: TextField | None = None
        self.login_button: Button | None = None
        self.status_label: Label | None = None

    def set_username_field(self, field: TextField) -> None:
        self.username_field = field
        self._update_login_button()

    def set_password_field(self, field: TextField) -> None:
        self.password_field = field
        self._update_login_button()

    def set_login_button(self, button: Button) -> None:
        self.login_button = button
        self._update_login_button()  # applies the rule at once: starts disabled

    def set_status_label(self, label: Label) -> None:
        self.status_label = label

    def component_changed(self, component: UIComponent) -> None:
        if component in (self.username_field, self.password_field):
            self._update_login_button()
        elif component is self.login_button:
            self._attempt_login()

    def _update_login_button(self) -> None:
        if self.login_button is None:
            return
        self.login_button.enabled = bool(
            self.username_field and self.username_field.text
            and self.password_field and self.password_field.text
        )

    def _attempt_login(self) -> None:
        if not (self.username_field and self.password_field and self.status_label):
            return
        # Hard-coded credentials are for illustration only.
        if self.username_field.text == "admin" and self.password_field.text == "1234":
            self.status_label.text = "Login successful!"
        else:
            self.status_label.text = "Invalid credentials."


class RecordingFormMediator(FormMediator):
    """Test helper: records which component reported each change."""

    def __init__(self) -> None:
        super().__init__()
        self.reports: list[UIComponent] = []

    def component_changed(self, component: UIComponent) -> None:
        self.reports.append(component)
        super().component_changed(component)


def main() -> None:
    form = RecordingFormMediator()
    username = TextField(form)
    password = TextField(form)
    login = Button(form)
    status = Label(form)
    form.set_username_field(username)
    form.set_password_field(password)
    form.set_login_button(login)
    form.set_status_label(status)

    # The button starts disabled, and clicking it does nothing.
    assert login.enabled is False
    login.click()
    assert status.text == "" and form.reports == []
    print("Button enabled before typing:", login.enabled)

    username.text = "admin"
    assert form.reports == [username]  # the field reported to the mediator, with itself
    assert login.enabled is False  # password still empty
    password.text = "wrong"
    assert login.enabled is True
    assert status.text == ""  # typing only affects the button
    print("Button enabled after typing both fields:", login.enabled)

    login.click()
    print("Status after wrong password:", status.text)
    assert status.text == "Invalid credentials."
    assert (username.text, password.text) == ("admin", "wrong")  # clicking does not touch the fields
    assert form.reports[-1] is login

    password.text = "1234"
    login.click()
    print("Status after correct password:", status.text)
    assert status.text == "Login successful!"

    username.text = ""
    assert login.enabled is False  # clearing a field disables the button again
    print("Button enabled after clearing username:", login.enabled)

    # No component holds a reference to another component: only to the mediator.
    for component in (username, password, login, status):
        others = [v for v in vars(component).values() if isinstance(v, UIComponent)]
        assert others == [] and component.mediator is form
    print("\nAll mediator checks passed.")


if __name__ == "__main__":
    main()
