// Colours copied from the web app's index.css so both look the same.
#pragma once
#include <QString>

struct Theme {
    QString bg, surface, surface2, border, fg, muted, accent, accentHover, accentSoft, accentFg, danger, dangerSoft, warning, warningSoft;
    static Theme light() {
        return {"#eef0f3", "#ffffff", "#f6f7f9", "#dfe2e7", "#171b22", "#5d6573", "#2e7d57", "#276b4a", "#e3f1e9", "#ffffff", "#b42318", "#fdecea", "#9a5b0b", "#fdf1df"};
    }
    static Theme dark() {
        return {"#11141a", "#181c23", "#1f242d", "#2a303b", "#e6e9ef", "#98a1b0", "#6cc596", "#84d3a9", "#173226", "#0b1d13", "#f2877d", "#3a1b19", "#f0b45a", "#36270f"};
    }
    QString stylesheet() const {
        return QString(R"(
* { font-family: "IBM Plex Sans Arabic", "Segoe UI", "Noto Sans Arabic", sans-serif; font-size: 14px; }
QMainWindow, QWidget#page { background: %1; }
QLabel { color: %5; }
QLabel#muted { color: %6; }
QLabel#title { font-size: 22px; font-weight: 700; }
QFrame#card { background: %2; border: 1px solid %4; border-radius: 12px; }
QFrame#sidebar { background: %2; border-left: 1px solid %4; }
QLabel#brand { font-size: 18px; font-weight: 800; color: %7; padding: 18px 16px 10px 16px; }
QListWidget#nav { background: transparent; border: none; outline: none; padding: 6px; }
QListWidget#nav::item { color: %5; padding: 10px 12px; border-radius: 8px; margin: 2px 0; }
QListWidget#nav::item:hover { background: %3; }
QListWidget#nav::item:selected { background: %9; color: %7; font-weight: 600; }
QPushButton { background: %2; color: %5; border: 1px solid %4; border-radius: 8px; padding: 8px 16px; }
QPushButton:hover { background: %3; }
QPushButton#primary { background: %7; color: %10; border: none; font-weight: 600; }
QPushButton#primary:hover { background: %8; }
QPushButton:disabled { color: %6; }
QTableWidget { background: %2; color: %5; border: 1px solid %4; border-radius: 10px; gridline-color: %4; selection-background-color: %9; selection-color: %5; }
QHeaderView::section { background: %3; color: %6; border: none; border-bottom: 1px solid %4; padding: 8px; font-weight: 600; }
QProgressBar { background: %3; border: none; border-radius: 4px; height: 8px; text-align: center; color: transparent; }
QProgressBar::chunk { background: %7; border-radius: 4px; }
)").arg(bg, surface, surface2, border, fg, muted, accent, accentHover, accentSoft, accentFg);
    }
};
