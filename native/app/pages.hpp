#pragma once
#include <uniomr/services.hpp>

#include <QWidget>

class QComboBox;
class QLineEdit;
class QTableWidget;
class QLabel;

/// Runs `fn`, showing service errors in a message box (Arabic summary + engine message).
bool guarded(QWidget* parent, const std::function<void()>& fn);

class StudentsPage : public QWidget {
    Q_OBJECT
public:
    explicit StudentsPage(uniomr::Services& sv, QWidget* parent = nullptr);
    void refresh();
signals:
    void changed();
private:
    void importFile();
    void edit(long long id);
    void removeSelected();
    uniomr::Services& sv_;
    QLineEdit* search_;
    QComboBox* dept_;
    QTableWidget* table_;
    QLabel* count_;
};

class ExamsPage : public QWidget {
    Q_OBJECT
public:
    explicit ExamsPage(uniomr::Services& sv, QWidget* parent = nullptr);
    void refresh();
signals:
    void changed();
private:
    long long currentId() const;
    void create();
    void settings();
    void keyEditor();
    void enrol();
    void duplicate();
    void remove();
    uniomr::Services& sv_;
    QTableWidget* table_;
};
