#include "mainwindow.hpp"
#include "pages.hpp"

#include <QtConcurrent>
#include <QElapsedTimer>
#include <QFile>
#include <QFileDialog>
#include <QHBoxLayout>
#include <QHeaderView>
#include <QLabel>
#include <QListWidget>
#include <QMessageBox>
#include <QProgressBar>
#include <QPushButton>
#include <QStackedWidget>
#include <QTableWidget>
#include <QVBoxLayout>

namespace {
const char* kPages[] = {"لوحة التحكم", "الامتحانات", "المسح والتصحيح", "الطلاب", "النتائج", "القوالب", "الإعدادات"};
constexpr int kScanPage = 2;

QLabel* label(const QString& text, const char* name = nullptr) {
    auto* l = new QLabel(text);
    if (name) l->setObjectName(name);
    l->setWordWrap(true);
    return l;
}

PageOutcome readOne(const QString& path, std::shared_ptr<uniomr::Layout> layout) {
    PageOutcome o;
    o.file = path;
    QElapsedTimer t;
    t.start();
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) { o.error = "تعذر فتح الملف"; return o; }
    const QByteArray raw = f.readAll();
    try {
        std::vector<unsigned char> bytes(raw.begin(), raw.end());
        const auto res = uniomr::read_sheet(uniomr::load_gray(bytes), *layout);
        o.ok = true;
        o.total = static_cast<int>(res.answers.size());
        for (const auto& a : res.answers) {
            if (a.flag == "blank") ++o.blank;
            else if (!a.detected.empty()) ++o.answered;
            if (a.needs_review) ++o.review;
        }
        if (!res.ids.empty()) o.studentId = QString::fromStdString(res.ids.front().value);
        if (res.needs_review && o.review == 0) o.review = 1;
    } catch (const uniomr::SheetReadError& e) {
        o.error = QString::fromUtf8(e.what());
    } catch (const std::exception& e) {
        o.error = QString::fromUtf8(e.what());
    }
    o.ms = static_cast<double>(t.nsecsElapsed()) / 1e6;
    return o;
}
}  // namespace

MainWindow::MainWindow(uniomr::Services& services) : sv_(services) {
    setWindowTitle("UniOMR");
    resize(1180, 740);
    setLayoutDirection(Qt::RightToLeft);

    auto* root = new QWidget;
    auto* row = new QHBoxLayout(root);
    row->setContentsMargins(0, 0, 0, 0);
    row->setSpacing(0);

    auto* side = new QFrame;
    side->setObjectName("sidebar");
    side->setFixedWidth(220);
    auto* sv = new QVBoxLayout(side);
    sv->setContentsMargins(0, 0, 0, 0);
    sv->addWidget(label("UniOMR", "brand"));
    auto* nav = nav_ = new QListWidget;
    nav->setObjectName("nav");
    for (const char* p : kPages) nav->addItem(QString::fromUtf8(p));
    sv->addWidget(nav, 1);
    row->addWidget(side);

    stack_ = new QStackedWidget;
    for (int i = 0; i < static_cast<int>(std::size(kPages)); ++i) {
        QWidget* page = nullptr;
        if (i == kScanPage) page = buildScanPage();
        else if (i == 1) page = new ExamsPage(sv_);
        else if (i == 3) page = new StudentsPage(sv_);
        else page = buildPlaceholder(QString::fromUtf8(kPages[i]));
        stack_->addWidget(page);
    }
    // Keep pages in sync: a student import changes the exam counts and vice versa.
    auto* exams = qobject_cast<ExamsPage*>(stack_->widget(1));
    auto* students = qobject_cast<StudentsPage*>(stack_->widget(3));
    connect(exams, &ExamsPage::changed, students, &StudentsPage::refresh);
    connect(students, &StudentsPage::changed, exams, &ExamsPage::refresh);
    row->addWidget(stack_, 1);
    setCentralWidget(root);

    connect(nav, &QListWidget::currentRowChanged, stack_, &QStackedWidget::setCurrentIndex);
    nav->setCurrentRow(kScanPage);
}

QWidget* MainWindow::buildPlaceholder(const QString& title) {
    auto* w = new QWidget;
    w->setObjectName("page");
    auto* v = new QVBoxLayout(w);
    v->setContentsMargins(28, 24, 28, 24);
    v->addWidget(label(title, "title"));
    v->addWidget(label("هذه الصفحة قيد النقل من النسخة القديمة إلى C++.", "muted"));
    v->addStretch();
    return w;
}

QWidget* MainWindow::buildScanPage() {
    auto* w = new QWidget;
    w->setObjectName("page");
    auto* v = new QVBoxLayout(w);
    v->setContentsMargins(28, 24, 28, 24);
    v->setSpacing(14);
    v->addWidget(label("المسح والتصحيح", "title"));

    auto* card = new QFrame;
    card->setObjectName("card");
    auto* cv = new QHBoxLayout(card);
    cv->setContentsMargins(16, 14, 16, 14);
    layoutLabel_ = label("لم يُحمَّل قالب بعد", "muted");
    cv->addWidget(layoutLabel_, 1);
    auto* layoutBtn = new QPushButton("اختيار القالب (JSON)");
    connect(layoutBtn, &QPushButton::clicked, this, &MainWindow::chooseLayout);
    cv->addWidget(layoutBtn);
    scanBtn_ = new QPushButton("اختيار صور الأوراق");
    scanBtn_->setObjectName("primary");
    scanBtn_->setEnabled(false);
    connect(scanBtn_, &QPushButton::clicked, this, &MainWindow::chooseImages);
    cv->addWidget(scanBtn_);
    v->addWidget(card);

    progress_ = new QProgressBar;
    progress_->setFixedHeight(8);
    progress_->hide();
    v->addWidget(progress_);
    summary_ = label("", "muted");
    v->addWidget(summary_);

    table_ = new QTableWidget(0, 6);
    table_->setHorizontalHeaderLabels({"الملف", "رقم الطالب", "مجاب", "فارغ", "للمراجعة", "الحالة"});
    table_->horizontalHeader()->setSectionResizeMode(0, QHeaderView::Stretch);
    table_->horizontalHeader()->setSectionResizeMode(5, QHeaderView::Stretch);
    table_->verticalHeader()->hide();
    table_->setEditTriggers(QAbstractItemView::NoEditTriggers);
    table_->setSelectionBehavior(QAbstractItemView::SelectRows);
    v->addWidget(table_, 1);
    return w;
}

void MainWindow::chooseLayout() {
    const QString p = QFileDialog::getOpenFileName(this, "اختيار القالب", {}, "Layout (*.json)");
    if (!p.isEmpty()) loadLayoutFile(p);
}

void MainWindow::loadLayoutFile(const QString& path) {
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) { QMessageBox::warning(this, "UniOMR", "تعذر فتح ملف القالب"); return; }
    try {
        const QByteArray raw = f.readAll();
        layout_ = std::make_shared<uniomr::Layout>(uniomr::Layout::from_json(nlohmann::json::parse(raw.constData(), raw.constData() + raw.size())));
        layoutLabel_->setText(QString("القالب: %1 — %2 سؤال").arg(QString::fromStdString(layout_->layout_id)).arg(layout_->answers.size()));
        scanBtn_->setEnabled(true);
    } catch (const std::exception& e) {
        QMessageBox::warning(this, "UniOMR", QString("القالب غير صالح: %1").arg(QString::fromUtf8(e.what())));
    }
}

void MainWindow::chooseImages() {
    const QStringList files = QFileDialog::getOpenFileNames(this, "اختيار صور الأوراق", {}, "Images (*.png *.jpg *.jpeg *.tif *.tiff *.bmp)");
    if (!files.isEmpty()) scanFiles(files);
}

void MainWindow::scanFiles(const QStringList& files) {
    if (!layout_ || files.isEmpty() || (watcher_ && watcher_->isRunning())) return;
    table_->setRowCount(0);
    doneCount_ = 0;
    elapsedMs_ = 0;
    progress_->setRange(0, files.size());
    progress_->setValue(0);
    progress_->show();
    scanBtn_->setEnabled(false);
    auto layout = layout_;
    // Pages are independent, so they are read on every core; results arrive in order.
    QFuture<PageOutcome> fut = QtConcurrent::mapped(files, [layout](const QString& p) { return readOne(p, layout); });
    delete watcher_;
    watcher_ = new QFutureWatcher<PageOutcome>(this);
    connect(watcher_, &QFutureWatcher<PageOutcome>::resultReadyAt, this, [this](int i) { addRow(watcher_->resultAt(i)); });
    connect(watcher_, &QFutureWatcher<PageOutcome>::finished, this, [this, n = files.size()] {
        scanBtn_->setEnabled(true);
        progress_->hide();
        summary_->setText(QString("تمت قراءة %1 ورقة — متوسط %2 ملّي ثانية للورقة (لكل نواة)").arg(n).arg(elapsedMs_ / std::max<qsizetype>(1, n), 0, 'f', 0));
    });
    watcher_->setFuture(fut);
}

void MainWindow::addRow(const PageOutcome& o) {
    ++doneCount_;
    elapsedMs_ += o.ms;
    progress_->setValue(doneCount_);
    const int r = table_->rowCount();
    table_->insertRow(r);
    auto set = [&](int c, const QString& t) {
        auto* it = new QTableWidgetItem(t);
        it->setTextAlignment(Qt::AlignCenter);
        table_->setItem(r, c, it);
    };
    set(0, QFileInfo(o.file).fileName());
    table_->item(r, 0)->setTextAlignment(Qt::AlignVCenter | Qt::AlignLeft);
    if (!o.ok) {
        set(1, "—"); set(2, "—"); set(3, "—"); set(4, "—"); set(5, o.error);
        for (int c = 0; c < 6; ++c) table_->item(r, c)->setForeground(QColor("#b42318"));
        return;
    }
    set(1, o.studentId.isEmpty() ? "—" : o.studentId);
    set(2, QString::number(o.answered));
    set(3, QString::number(o.blank));
    set(4, QString::number(o.review));
    set(5, o.review ? "يحتاج مراجعة" : "سليمة");
    if (o.review) for (int c = 0; c < 6; ++c) table_->item(r, c)->setForeground(QColor("#9a5b0b"));
}

void MainWindow::showPage(int index) { nav_->setCurrentRow(index); }
