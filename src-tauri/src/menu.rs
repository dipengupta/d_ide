//! The macOS menu bar. Tauri's own menu has "Close Window" on Cmd+W, and gets
//! the key whenever nothing in the page has the keyboard. Here Cmd+W closes
//! the current file or terminal, wherever the keyboard is.

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as Item, Submenu, WINDOW_SUBMENU_ID};
use tauri::{App, Emitter};

const CLOSE: &str = "close";

pub fn set(app: &App) -> tauri::Result<()> {
    let separator = || Item::separator(app);
    let name = app.package_info().name.clone();
    let menu = Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                name,
                true,
                &[
                    &Item::about(app, None, None)?,
                    &separator()?,
                    &Item::services(app, None)?,
                    &separator()?,
                    &Item::hide(app, None)?,
                    &Item::hide_others(app, None)?,
                    &Item::show_all(app, None)?,
                    &separator()?,
                    &Item::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[&MenuItem::with_id(
                    app,
                    CLOSE,
                    "Close",
                    true,
                    Some("Cmd+W"),
                )?],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &Item::undo(app, None)?,
                    &Item::redo(app, None)?,
                    &separator()?,
                    &Item::cut(app, None)?,
                    &Item::copy(app, None)?,
                    &Item::paste(app, None)?,
                    &Item::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(app, "View", true, &[&Item::fullscreen(app, None)?])?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                "Window",
                true,
                &[&Item::minimize(app, None)?, &Item::maximize(app, None)?],
            )?,
        ],
    )?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if event.id() == CLOSE {
            let _ = app.emit("close-current", ());
        }
    });
    Ok(())
}
