#pragma once
#include <QMainWindow>
#include <QFutureWatcher>
#include <uniomr/omr.hpp>
#include <uniomr/services.hpp>
#include <memory>

class QLabel;
class QListWidget;
class QProgressBar;
class QPushButton;
class QStackedWidget;
class QTableWidget;

struct PageOutcome {
    QString file;
    bool ok = false;
    QString error;
    QString studentId;
    int answered = 0, blank = 0, review = 0, total = 0;
    double ms = 0;
};

class MainWindow : public QMainWindow {
    Q_OBJECT
public:
    explicit MainWindow(uniomr::Services& services);
    void loadLayoutFile(const QString& path);
    void scanFiles(const QStringList& files);
    void showPage(int index);

private:
    QWidget* buildScanPage();
    QWidget* buildPlaceholder(const QString& title);
    void chooseLayout();
    void chooseImages();
    void addRow(const PageOutcome& o);

    QStackedWidget* stack_ = nullptr;
    QListWidget* nav_ = nullptr;
    QLabel* layoutLabel_ = nullptr;
    QLabel* summary_ = nullptr;
    QPushButton* scanBtn_ = nullptr;
    QProgressBar* progress_ = nullptr;
    QTableWidget* table_ = nullptr;
    uniomr::Services& sv_;
    std::shared_ptr<uniomr::Layout> layout_;
    QFutureWatcher<PageOutcome>* watcher_ = nullptr;
    int doneCount_ = 0;
    double elapsedMs_ = 0;
};
