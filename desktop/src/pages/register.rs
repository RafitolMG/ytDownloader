//! Sign-up inside the app: a HomeAuth account through POST /api/auth/register,
//! which answers like the login (cookie included), so the app goes in the same way.

use crate::api::ApiError;
use crate::app::App;
use crate::*;
use serde_json::json;
use slint::{ComponentHandle, SharedString};
use std::rc::Rc;

/// The fields the server would turn down (backend `_register_problems`, the
/// same limits HomeAuth has).
pub fn check(f: &SignupForm) -> SignupFields {
    let len = |s: &str| s.trim().chars().count();
    let code = f.code.trim();
    SignupFields {
        name: !(1..=100).contains(&len(&f.name)),
        surname: !(1..=100).contains(&len(&f.surname)),
        username: !(3..=50).contains(&len(&f.username)),
        email: !email_ok(f.email.trim()),
        password: !(8..=100).contains(&f.password.chars().count()),
        code: !(code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit())),
    }
}

/// The server's `^[^@\s]+@[^@\s]+\.[^@\s]+$`, up to 255 characters.
fn email_ok(e: &str) -> bool {
    if e.chars().count() > 255 || e.chars().any(char::is_whitespace) {
        return false;
    }
    let Some((user, domain)) = e.split_once('@') else { return false };
    !user.is_empty() && !domain.contains('@') && domain.char_indices().any(|(i, c)| c == '.' && i > 0 && i + 1 < domain.len())
}

/// A refusal as the form shows it: the message's key and the fields to mark.
fn refusal(e: &ApiError) -> (&'static str, SignupFields) {
    let mut bad = SignupFields::default();
    let key = match (e.status, e.detail()) {
        // invalid:username,email (or a bare "invalid" when HomeAuth names none)
        (400, d) if d == "invalid" || d.starts_with("invalid:") => {
            for f in d.trim_start_matches("invalid").trim_start_matches(':').split(',') {
                match f.trim() {
                    "name" => bad.name = true,
                    "surname" => bad.surname = true,
                    "username" => bad.username = true,
                    "email" => bad.email = true,
                    "password" => bad.password = true,
                    "code" => bad.code = true,
                    _ => {}
                }
            }
            "register.invalid"
        }
        (403, "bad_code") => {
            bad.code = true;
            "register.badCode"
        }
        (409, "username_taken") => {
            bad.username = true;
            "register.usernameTaken"
        }
        (409, "email_taken") => {
            bad.email = true;
            "register.emailTaken"
        }
        (429, _) => "register.tooMany",
        (0 | 503, _) => "login.unreachable",
        _ => "register.error",
    };
    (key, bad)
}

impl App {
    pub fn wire_register(self: &Rc<Self>, ui: &AppWindow) {
        let g = ui.global::<Signup>();
        g.on_check(|f| check(&f));
        let app = Rc::downgrade(self);
        g.on_show(move |open| {
            if let Some(app) = app.upgrade() {
                app.signup_show(open);
            }
        });
        let app = Rc::downgrade(self);
        g.on_submit(move |f| {
            if let Some(app) = app.upgrade() {
                app.register(f);
            }
        });
    }

    /// The form (or the login again), without what the other one said last.
    pub fn signup_show(&self, open: bool) {
        let ui = self.ui();
        let g = ui.global::<Signup>();
        g.set_open(open);
        g.set_error(SharedString::default());
        g.set_refused(SignupFields::default());
        ui.global::<Session>().set_error(SharedString::default());
    }

    fn register(self: &Rc<Self>, f: SignupForm) {
        let ui = self.ui();
        ui.global::<Session>().set_busy(true);
        ui.global::<Signup>().set_error(SharedString::default());
        let form = json!({
            "name": f.name.as_str(),
            "surname": f.surname.as_str(),
            "username": f.username.as_str(),
            "email": f.email.as_str(),
            "password": f.password.as_str(),
            "code": f.code.as_str(),
        });
        let api = self.api();
        self.fetch(async move { api.register(form).await }, |app, r| match r {
            Ok(me) => app.signed_in(me),
            Err(e) => {
                let (key, bad) = refusal(&e);
                let ui = app.ui();
                let g = ui.global::<Signup>();
                g.set_error(app.t(key).into());
                g.set_refused(bad);
                g.set_tries(g.get_tries() + 1);
                ui.global::<Session>().set_busy(false);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn form() -> SignupForm {
        SignupForm {
            name: "Rafa".into(),
            surname: "Martín".into(),
            username: "rafa2".into(),
            email: "rafa@example.com".into(),
            password: "correct-horse".into(),
            code: "246810".into(),
        }
    }

    fn err(status: u16, detail: &str) -> ApiError {
        ApiError { status, message: format!("{status}: {detail}") }
    }

    #[test]
    fn a_good_form_passes() {
        assert_eq!(check(&form()), SignupFields::default());
    }

    #[test]
    fn limits() {
        let mut f = form();
        f.username = " ab ".into();
        f.name = "   ".into();
        f.password = "1234567".into();
        f.code = "24681".into();
        let bad = check(&f);
        assert!(bad.username && bad.name && bad.password && bad.code);
        assert!(!bad.surname && !bad.email);
        f.username = "x".repeat(50).into();
        f.password = "ñ".repeat(100).into();
        f.code = " 246810 ".into();
        assert!(!check(&f).username && !check(&f).password && !check(&f).code);
        f.username = "x".repeat(51).into();
        f.code = "24681a".into();
        assert!(check(&f).username && check(&f).code);
    }

    #[test]
    fn emails() {
        for ok in ["a@b.co", "rafa.m@mail.example.es", " a@b.c "] {
            assert!(email_ok(ok.trim()), "{ok}");
        }
        for bad in ["", "a@b", "@b.co", "a@.co", "a@b.", "a@@b.co", "a b@c.de", "a@b@c.de"] {
            assert!(!email_ok(bad), "{bad}");
        }
        assert!(!email_ok(&format!("{}@b.co", "a".repeat(251))));
    }

    #[test]
    fn refusals() {
        let (key, bad) = refusal(&err(400, "invalid:email,username"));
        assert_eq!(key, "register.invalid");
        assert!(bad.email && bad.username && !bad.code);
        assert_eq!(refusal(&err(400, "invalid")), ("register.invalid", SignupFields::default()));
        let (key, bad) = refusal(&err(403, "bad_code"));
        assert_eq!(key, "register.badCode");
        assert!(bad.code && !bad.username);
        assert!(refusal(&err(409, "username_taken")).1.username);
        assert!(refusal(&err(409, "email_taken")).1.email);
        assert_eq!(refusal(&err(429, "too many sign-up attempts")).0, "register.tooMany");
        assert_eq!(refusal(&err(503, "auth service unreachable")).0, "login.unreachable");
        assert_eq!(refusal(&ApiError { status: 0, message: "connection refused".into() }).0, "login.unreachable");
        assert_eq!(refusal(&err(502, "boom")).0, "register.error");
        assert_eq!(refusal(&err(403, "forbidden")).0, "register.error");
    }
}
