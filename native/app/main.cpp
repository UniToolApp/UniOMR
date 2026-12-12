#include "mainwindow.hpp"
#include "theme.hpp"

#include <uniomr/services.hpp>

#include <QDir>
#include <QStandardPaths>
#include <QMessageBox>

#include <QApplication>
#include <memory>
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

    // Same data folder as the Python/web edition, so existing exams and students open as they are.
    QString dataDir = qEnvironmentVariable("UNIOMR_DATA_DIR");
    if (dataDir.isEmpty()) {
#ifdef Q_OS_WIN
        dataDir = qEnvironmentVariable("APPDATA") + "/UniOMR";
#else
        dataDir = QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation) + "/UniOMR";
#endif
    }
    QDir().mkpath(dataDir);
    std::unique_ptr<uniomr::Database> db;
    try {
        db = std::make_unique<uniomr::Database>(std::filesystem::path(QDir(dataDir).filePath("uniomr.sqlite3").toStdU16String()));
    } catch (const std::exception& e) {
        QMessageBox::critical(nullptr, "UniOMR", QString("تعذر فتح قاعدة البيانات:\n%1").arg(QString::fromUtf8(e.what())));
        return 1;
    }
    uniomr::Services services(*db);
    MainWindow w(services);
    // Developer shortcut: uniomr-app <layout.json> [images...]
    const QStringList args = app.arguments();
    if (args.size() > 1) w.loadLayoutFile(args[1]);
    if (args.size() > 2) w.scanFiles(args.mid(2));
    if (const QByteArray page = qgetenv("UNIOMR_PAGE"); !page.isEmpty()) w.showPage(page.toInt());
    w.show();
    // Developer hook: UNIOMR_SHOT=/path.png saves a screenshot after 3 s and exits.
    if (const QByteArray shot = qgetenv("UNIOMR_SHOT"); !shot.isEmpty())
        QTimer::singleShot(3000, &app, [&w, &app, shot] { w.grab().save(QString::fromLocal8Bit(shot)); app.quit(); });
    return app.exec();
}
