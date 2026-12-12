#include "mainwindow.hpp"
#include "theme.hpp"

#include <QApplication>
#include <QPalette>
#include <QTimer>
#include <QWidget>
#include <QStyleHints>

int main(int argc, char** argv) {
    QApplication app(argc, argv);
    app.setApplicationName("UniOMR");
    app.setStyle("Fusion");
    #if QT_VERSION >= QT_VERSION_CHECK(6, 5, 0)
    const bool dark = app.styleHints()->colorScheme() == Qt::ColorScheme::Dark;
#else
    const bool dark = app.palette().color(QPalette::Window).lightness() < 128;
#endif
    app.setStyleSheet((dark ? Theme::dark() : Theme::light()).stylesheet());

    MainWindow w;
    // Developer shortcut: uniomr-app <layout.json> [images...]
    const QStringList args = app.arguments();
    if (args.size() > 1) w.loadLayoutFile(args[1]);
    if (args.size() > 2) w.scanFiles(args.mid(2));
    w.show();
    // Developer hook: UNIOMR_SHOT=/path.png saves a screenshot after 3 s and exits.
    if (const QByteArray shot = qgetenv("UNIOMR_SHOT"); !shot.isEmpty())
        QTimer::singleShot(3000, &app, [&w, &app, shot] { w.grab().save(QString::fromLocal8Bit(shot)); app.quit(); });
    return app.exec();
}
