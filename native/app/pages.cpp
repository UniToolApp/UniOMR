#include "pages.hpp"

#include <QCheckBox>
#include <QComboBox>
#include <QDialog>
#include <QDialogButtonBox>
#include <QDoubleSpinBox>
#include <QFile>
#include <QFileDialog>
#include <QFormLayout>
#include <QGridLayout>
#include <QHBoxLayout>
#include <QHeaderView>
#include <QInputDialog>
#include <QLabel>
#include <QLineEdit>
#include <QMessageBox>
#include <QPushButton>
#include <QScrollArea>
#include <QSpinBox>
#include <QTableWidget>
#include <QTimer>
#include <QVBoxLayout>

using nlohmann::json;
using uniomr::ServiceError;

namespace {
QString q(const std::string& s) { return QString::fromStdString(s); }
std::string s(const QString& t) { return t.toStdString(); }
QString jq(const json& v) { return v.is_null() ? QString() : v.is_string() ? q(v.get<std::string>()) : q(v.dump()); }

QString describe(const ServiceError& e) {
    QString head;
    const std::string c = e.code();
    if (c == "validation") head = "تحقق من الحقول";
    else if (c == "not_found") head = "غير موجود";
    else if (c == "in_use") head = "العنصر مستخدم";
    else if (c == "columns") head = "لم يتم التعرف على الأعمدة";
    else if (c == "empty") head = "الملف فارغ";
    else if (c == "invalid_file") head = "ملف غير صالح";
    else head = "تعذر تنفيذ العملية";
    QString text = head + "\n" + q(e.what());
    if (e.data().is_object()) for (auto it = e.data().begin(); it != e.data().end(); ++it) text += "\n• " + q(it.key()) + ": " + jq(it.value());
    return text;
}

QPushButton* button(const QString& text, bool primary = false) {
    auto* b = new QPushButton(text);
    if (primary) b->setObjectName("primary");
    return b;
}

QTableWidgetItem* cell(const QString& t, bool center = true) {
    auto* it = new QTableWidgetItem(t);
    it->setTextAlignment(center ? Qt::AlignCenter : (Qt::AlignVCenter | Qt::AlignRight));
    return it;
}

QTableWidget* makeTable(const QStringList& headers) {
    auto* t = new QTableWidget(0, headers.size());
    t->setHorizontalHeaderLabels(headers);
    t->horizontalHeader()->setStretchLastSection(false);
    t->horizontalHeader()->setSectionResizeMode(QHeaderView::ResizeToContents);
    t->horizontalHeader()->setSectionResizeMode(1, QHeaderView::Stretch);
    t->horizontalHeader()->setMinimumSectionSize(40);
    t->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
    t->verticalHeader()->hide();
    t->setEditTriggers(QAbstractItemView::NoEditTriggers);
    t->setSelectionBehavior(QAbstractItemView::SelectRows);
    t->setAlternatingRowColors(false);
    return t;
}

QLabel* title(const QString& text) {
    auto* l = new QLabel(text);
    l->setObjectName("title");
    return l;
}
}  // namespace

bool guarded(QWidget* parent, const std::function<void()>& fn) {
    try {
        fn();
        return true;
    } catch (const ServiceError& e) {
        QMessageBox::warning(parent, "UniOMR", describe(e));
    } catch (const std::exception& e) {
        QMessageBox::critical(parent, "UniOMR", QString("خطأ غير متوقع:\n") + QString::fromUtf8(e.what()));
    }
    return false;
}

// =================================================================== students
StudentsPage::StudentsPage(uniomr::Services& sv, QWidget* parent) : QWidget(parent), sv_(sv) {
    setObjectName("page");
    auto* v = new QVBoxLayout(this);
    v->setContentsMargins(28, 24, 28, 24);
    v->setSpacing(14);
    v->addWidget(title("الطلاب"));

    auto* bar = new QHBoxLayout;
    search_ = new QLineEdit;
    search_->setPlaceholderText("بحث بالاسم أو الرقم…");
    search_->setClearButtonEnabled(true);
    dept_ = new QComboBox;
    auto* imp = button("استيراد من Excel / CSV", true);
    auto* add = button("إضافة طالب");
    auto* del = button("حذف المحدد");
    bar->addWidget(search_, 1);
    bar->addWidget(dept_);
    bar->addWidget(add);
    bar->addWidget(del);
    bar->addWidget(imp);
    v->addLayout(bar);
    count_ = new QLabel;
    count_->setObjectName("muted");
    v->addWidget(count_);
    table_ = makeTable({"الرقم الجامعي", "الاسم", "القسم", "المرحلة", "الشعبة"});
    table_->setSelectionMode(QAbstractItemView::ExtendedSelection);
    v->addWidget(table_, 1);

    auto* debounce = new QTimer(this);
    debounce->setSingleShot(true);
    debounce->setInterval(200);
    connect(search_, &QLineEdit::textChanged, debounce, qOverload<>(&QTimer::start));
    connect(debounce, &QTimer::timeout, this, &StudentsPage::refresh);
    connect(dept_, &QComboBox::currentIndexChanged, this, [this] { refresh(); });
    connect(imp, &QPushButton::clicked, this, &StudentsPage::importFile);
    connect(add, &QPushButton::clicked, this, [this] { edit(0); });
    connect(del, &QPushButton::clicked, this, &StudentsPage::removeSelected);
    connect(table_, &QTableWidget::cellDoubleClicked, this, [this](int r, int) { edit(table_->item(r, 0)->data(Qt::UserRole).toLongLong()); });
    refresh();
}

void StudentsPage::refresh() {
    guarded(this, [&] {
        const QString keep = dept_->currentData().toString();
        const json facets = sv_.students_facets();
        dept_->blockSignals(true);
        dept_->clear();
        dept_->addItem("كل الأقسام", "");
        for (const auto& d : facets["departments"]) dept_->addItem(jq(d), jq(d));
        const int idx = dept_->findData(keep);
        dept_->setCurrentIndex(idx < 0 ? 0 : idx);
        dept_->blockSignals(false);
        const json rows = sv_.students_list(s(search_->text()), s(dept_->currentData().toString()));
        table_->setUpdatesEnabled(false);
        table_->setRowCount(0);
        table_->setRowCount(static_cast<int>(rows.size()));
        int r = 0;
        for (const auto& row : rows) {
            auto* num = cell(jq(row["student_number"]));
            num->setData(Qt::UserRole, row["id"].get<long long>());
            table_->setItem(r, 0, num);
            table_->setItem(r, 1, cell(jq(row["full_name"]), false));
            table_->setItem(r, 2, cell(jq(row["department"])));
            table_->setItem(r, 3, cell(jq(row["stage"])));
            table_->setItem(r, 4, cell(jq(row["section"])));
            ++r;
        }
        table_->setUpdatesEnabled(true);
        count_->setText(QString("%1 طالب معروض من أصل %2").arg(rows.size()).arg(facets["total"].get<long long>()));
    });
}

void StudentsPage::importFile() {
    const QString path = QFileDialog::getOpenFileName(this, "اختيار ملف الطلاب", {}, "Excel / CSV (*.xlsx *.xlsm *.csv *.txt)");
    if (path.isEmpty()) return;
    guarded(this, [&] {
        const json p = sv_.students_import(s(path), "preview");
        QString msg = QString("الصفوف: %1\nجديد: %2\nتحديث: %3\nغير صالح: %4\n\nالأعمدة المكتشفة:\n")
                          .arg(p["rows"].get<long long>()).arg(p["new"].get<long long>()).arg(p["updated"].get<long long>()).arg(p["invalid"].get<long long>());
        for (auto it = p["columns"].begin(); it != p["columns"].end(); ++it) msg += "• " + q(it.key()) + " ← " + jq(it.value()) + "\n";
        int shown = 0;
        for (const auto& pr : p["problems"]) {
            if (shown++ == 5) { msg += "…\n"; break; }
            msg += QString("\nسطر %1: ").arg(pr["row"].get<long long>());
            for (auto it = pr["errors"].begin(); it != pr["errors"].end(); ++it) msg += jq(it.value()) + " ";
        }
        QMessageBox box(QMessageBox::Question, "استيراد الطلاب", msg, QMessageBox::NoButton, this);
        auto* ok = box.addButton("استيراد", QMessageBox::AcceptRole);
        box.addButton("إلغاء", QMessageBox::RejectRole);
        box.exec();
        if (box.clickedButton() != ok) return;
        const json r = sv_.students_import(s(path), "commit");
        QMessageBox::information(this, "UniOMR", QString("تم: %1 جديد، %2 محدّث").arg(r["new"].get<long long>()).arg(r["updated"].get<long long>()));
        refresh();
        emit changed();
    });
}

void StudentsPage::edit(long long id) {
    json cur = json::object();
    if (id) cur = sv_.db.one("SELECT * FROM students WHERE id = ?", {id});
    QDialog dlg(this);
    dlg.setWindowTitle(id ? "تعديل طالب" : "إضافة طالب");
    dlg.setLayoutDirection(Qt::RightToLeft);
    auto* form = new QFormLayout(&dlg);
    std::vector<std::pair<const char*, QLineEdit*>> fields;
    for (auto [key, label] : {std::pair<const char*, const char*>{"student_number", "الرقم الجامعي"}, {"full_name", "الاسم"}, {"department", "القسم"}, {"stage", "المرحلة"}, {"section", "الشعبة"}}) {
        auto* e = new QLineEdit(cur.contains(key) ? jq(cur[key]) : QString());
        form->addRow(QString::fromUtf8(label), e);
        fields.push_back({key, e});
    }
    auto* bb = new QDialogButtonBox(QDialogButtonBox::Ok | QDialogButtonBox::Cancel);
    bb->button(QDialogButtonBox::Ok)->setText("حفظ");
    bb->button(QDialogButtonBox::Cancel)->setText("إلغاء");
    form->addRow(bb);
    connect(bb, &QDialogButtonBox::rejected, &dlg, &QDialog::reject);
    connect(bb, &QDialogButtonBox::accepted, &dlg, [&] {
        json rec = json::object();
        if (id) rec["id"] = id;
        for (auto& [k, e] : fields) rec[k] = s(e->text());
        if (guarded(&dlg, [&] { sv_.students_save(rec); })) dlg.accept();
    });
    if (dlg.exec() == QDialog::Accepted) { refresh(); emit changed(); }
}

void StudentsPage::removeSelected() {
    std::vector<long long> ids;
    for (const auto& idx : table_->selectionModel()->selectedRows()) ids.push_back(table_->item(idx.row(), 0)->data(Qt::UserRole).toLongLong());
    if (ids.empty()) return;
    if (QMessageBox::question(this, "حذف", QString("حذف %1 طالب؟").arg(ids.size())) != QMessageBox::Yes) return;
    if (guarded(this, [&] { sv_.students_delete(ids); })) { refresh(); emit changed(); }
}

// =================================================================== exams
ExamsPage::ExamsPage(uniomr::Services& sv, QWidget* parent) : QWidget(parent), sv_(sv) {
    setObjectName("page");
    auto* v = new QVBoxLayout(this);
    v->setContentsMargins(28, 24, 28, 24);
    v->setSpacing(14);
    v->addWidget(title("الامتحانات"));
    auto* bar = new QHBoxLayout;
    auto* create = button("امتحان جديد (من ملف قالب)", true);
    auto* settings = button("الإعدادات والدرجات");
    auto* key = button("مفتاح الإجابة");
    auto* enrol = button("تسجيل الطلاب");
    auto* dup = button("تكرار");
    auto* del = button("حذف");
    for (auto* b : {del, dup, enrol, key, settings}) bar->addWidget(b);
    bar->addStretch();
    bar->addWidget(create);
    v->addLayout(bar);
    table_ = makeTable({"#", "الامتحان", "الرمز", "السنة", "الأسئلة", "المفتاح", "الطلاب", "الأوراق", "الحالة"});
    table_->setSelectionMode(QAbstractItemView::SingleSelection);
    v->addWidget(table_, 1);
    connect(create, &QPushButton::clicked, this, &ExamsPage::create);
    connect(settings, &QPushButton::clicked, this, &ExamsPage::settings);
    connect(key, &QPushButton::clicked, this, &ExamsPage::keyEditor);
    connect(enrol, &QPushButton::clicked, this, &ExamsPage::enrol);
    connect(dup, &QPushButton::clicked, this, &ExamsPage::duplicate);
    connect(del, &QPushButton::clicked, this, &ExamsPage::remove);
    connect(table_, &QTableWidget::cellDoubleClicked, this, [this] { keyEditor(); });
    refresh();
}

long long ExamsPage::currentId() const {
    const auto rows = table_->selectionModel()->selectedRows();
    if (rows.isEmpty()) {
        QMessageBox::information(const_cast<ExamsPage*>(this), "UniOMR", "اختر امتحاناً من القائمة أولاً");
        return 0;
    }
    return table_->item(rows.first().row(), 0)->data(Qt::UserRole).toLongLong();
}

void ExamsPage::refresh() {
    guarded(this, [&] {
        const json exams = sv_.exams_list();
        table_->setRowCount(static_cast<int>(exams.size()));
        int r = 0;
        for (const auto& e : exams) {
            auto* id = cell(QString::number(e["id"].get<long long>()));
            id->setData(Qt::UserRole, e["id"].get<long long>());
            table_->setItem(r, 0, id);
            table_->setItem(r, 1, cell(jq(e["name"]), false));
            table_->setItem(r, 2, cell(jq(e["exam_code"])));
            table_->setItem(r, 3, cell(jq(e["academic_year"])));
            table_->setItem(r, 4, cell(QString::number(e["question_count"].get<long long>())));
            table_->setItem(r, 5, cell(QString("%1 / %2").arg(e["keyed_questions"].get<long long>()).arg(e["question_count"].get<long long>())));
            table_->setItem(r, 6, cell(QString::number(e["enrolled"].get<long long>())));
            table_->setItem(r, 7, cell(QString::number(e["papers"].get<long long>())));
            const QString st = jq(e["status"]);
            table_->setItem(r, 8, cell(st == "active" ? "فعّال" : st == "closed" ? "مؤرشف" : "مسودة"));
            ++r;
        }
    });
}

void ExamsPage::create() {
    const QString path = QFileDialog::getOpenFileName(this, "اختيار ملف قالب الورقة (layout.json)", {}, "Layout (*.json)");
    if (path.isEmpty()) return;
    bool ok = false;
    const QString name = QInputDialog::getText(this, "امتحان جديد", "اسم الامتحان:", QLineEdit::Normal, {}, &ok);
    if (!ok || name.trimmed().isEmpty()) return;
    guarded(this, [&] {
        QFile f(path);
        if (!f.open(QIODevice::ReadOnly)) throw ServiceError("invalid_file", "تعذر فتح الملف");
        const QByteArray raw = f.readAll();
        const json layout = json::parse(raw.constData(), raw.constData() + raw.size());
        sv_.exams_create(s(name), layout);
        refresh();
        emit changed();
    });
}

void ExamsPage::settings() {
    const long long id = currentId();
    if (!id) return;
    json e;
    if (!guarded(this, [&] { e = sv_.exams_get(id); })) return;
    QDialog dlg(this);
    dlg.setWindowTitle("إعدادات الامتحان");
    dlg.setLayoutDirection(Qt::RightToLeft);
    auto* form = new QFormLayout(&dlg);
    auto* name = new QLineEdit(jq(e["name"]));
    auto* code = new QLineEdit(jq(e["exam_code"]));
    auto* date = new QLineEdit(jq(e["exam_date"]));
    auto* year = new QLineEdit(jq(e["academic_year"]));
    auto* term = new QLineEdit(jq(e["term"]));
    auto spin = [&](const char* key, double hi) {
        auto* d = new QDoubleSpinBox;
        d->setRange(0, hi);
        d->setDecimals(2);
        d->setValue(e[key].get<double>());
        return d;
    };
    auto* marks = spin("marks_per_question", 100);
    auto* neg = spin("negative_marking", 100);
    auto* pass = spin("pass_percentage", 100);
    auto* bonus = spin("bonus_marks", 1000);
    auto* unans = new QComboBox;
    unans->addItem("صفر", "zero");
    unans->addItem("خصم (سالب)", "negative");
    unans->setCurrentIndex(unans->findData(jq(e["unanswered_policy"])));
    auto* multi = new QComboBox;
    multi->addItem("تُعدّ خاطئة", "wrong");
    multi->addItem("صفر بدون خصم", "zero");
    multi->setCurrentIndex(multi->findData(jq(e["multi_mark_policy"])));
    auto* negTotal = new QCheckBox("السماح بمجموع سالب");
    negTotal->setChecked(e["allow_negative_total"].get<long long>() != 0);
    auto* status = new QComboBox;
    status->addItem("مسودة", "draft");
    status->addItem("فعّال", "active");
    status->addItem("مؤرشف", "closed");
    status->setCurrentIndex(status->findData(jq(e["status"])));
    form->addRow("الاسم", name);
    form->addRow("الرمز", code);
    form->addRow("التاريخ", date);
    form->addRow("السنة الدراسية", year);
    form->addRow("الفصل", term);
    form->addRow("درجة السؤال", marks);
    form->addRow("خصم الخطأ", neg);
    form->addRow("بدون إجابة", unans);
    form->addRow("إجابات متعددة", multi);
    form->addRow("درجة إضافية", bonus);
    form->addRow("نسبة النجاح %", pass);
    form->addRow("", negTotal);
    form->addRow("الحالة", status);
    auto* bb = new QDialogButtonBox(QDialogButtonBox::Ok | QDialogButtonBox::Cancel);
    bb->button(QDialogButtonBox::Ok)->setText("حفظ");
    bb->button(QDialogButtonBox::Cancel)->setText("إلغاء");
    form->addRow(bb);
    connect(bb, &QDialogButtonBox::rejected, &dlg, &QDialog::reject);
    connect(bb, &QDialogButtonBox::accepted, &dlg, [&] {
        json p = {{"name", s(name->text())}, {"exam_code", s(code->text())}, {"exam_date", s(date->text())}, {"academic_year", s(year->text())},
                  {"term", s(term->text())}, {"marks_per_question", marks->value()}, {"negative_marking", neg->value()},
                  {"unanswered_policy", s(unans->currentData().toString())}, {"multi_mark_policy", s(multi->currentData().toString())},
                  {"bonus_marks", bonus->value()}, {"pass_percentage", pass->value()}, {"allow_negative_total", negTotal->isChecked()},
                  {"status", s(status->currentData().toString())}};
        if (guarded(&dlg, [&] { sv_.exams_update(id, p); })) dlg.accept();
    });
    if (dlg.exec() == QDialog::Accepted) { refresh(); emit changed(); }
}

void ExamsPage::keyEditor() {
    const long long id = currentId();
    if (!id) return;
    json exam, key;
    if (!guarded(this, [&] { exam = sv_.exams_get(id); key = sv_.exams_get_key(id); })) return;
    QDialog dlg(this);
    dlg.setWindowTitle("مفتاح الإجابة — " + jq(exam["name"]));
    dlg.setLayoutDirection(Qt::RightToLeft);
    dlg.resize(560, 640);
    auto* root = new QVBoxLayout(&dlg);
    auto* version = new QComboBox;
    for (const auto& v : key["versions"]) version->addItem(jq(v), jq(v));
    auto* vbar = new QHBoxLayout;
    vbar->addWidget(new QLabel(key["key_by"] == "stage" ? "المرحلة:" : key["key_by"] == "shift" ? "الفترة:" : "النموذج:"));
    vbar->addWidget(version);
    vbar->addStretch();
    root->addLayout(vbar);
    auto* hint = new QLabel("اضغط على الحروف لاختيار الإجابة الصحيحة (يمكن اختيار أكثر من حرف). «ملغى» يحذف السؤال من الدرجة.");
    hint->setObjectName("muted");
    hint->setWordWrap(true);
    root->addWidget(hint);
    auto* area = new QScrollArea;
    area->setWidgetResizable(true);
    auto* holder = new QWidget;
    auto* grid = new QGridLayout(holder);
    area->setWidget(holder);
    root->addWidget(area, 1);

    struct Row { long long q; std::vector<QPushButton*> opts; QDoubleSpinBox* marks; QCheckBox* dropped; };
    auto rows = std::make_shared<std::vector<Row>>();
    auto build = [&, rows](const json& k) {
        while (QLayoutItem* it = grid->takeAt(0)) { delete it->widget(); delete it; }
        rows->clear();
        int r = 0;
        for (const auto& qj : k["questions"]) {
            Row row{qj["question"].get<long long>(), {}, nullptr, nullptr};
            grid->addWidget(new QLabel(QString::number(row.q)), r, 0);
            const std::string correct = qj["correct"].get<std::string>();
            for (size_t i = 0; i < qj["options"].get<size_t>(); ++i) {
                const char letter = "ABCDE"[i];
                auto* b = new QPushButton(QString(QChar(letter)));
                b->setCheckable(true);
                b->setFixedWidth(40);
                b->setChecked(correct.find(letter) != std::string::npos);
                row.opts.push_back(b);
                grid->addWidget(b, r, 1 + static_cast<int>(i));
            }
            row.marks = new QDoubleSpinBox;
            row.marks->setRange(0, 100);
            row.marks->setSpecialValueText("افتراضي");
            row.marks->setValue(qj["marks"].is_null() ? 0 : qj["marks"].get<double>());
            grid->addWidget(row.marks, r, 6);
            row.dropped = new QCheckBox("ملغى");
            row.dropped->setChecked(qj["policy"] == "dropped");
            grid->addWidget(row.dropped, r, 7);
            rows->push_back(row);
            ++r;
        }
        grid->setRowStretch(r, 1);
    };
    build(key);
    connect(version, &QComboBox::currentIndexChanged, &dlg, [&, build](int) {
        guarded(&dlg, [&] { build(sv_.exams_get_key(id, s(version->currentData().toString()))); });
    });
    auto* bb = new QDialogButtonBox(QDialogButtonBox::Save | QDialogButtonBox::Close);
    bb->button(QDialogButtonBox::Save)->setText("حفظ المفتاح");
    bb->button(QDialogButtonBox::Close)->setText("إغلاق");
    root->addWidget(bb);
    connect(bb, &QDialogButtonBox::rejected, &dlg, &QDialog::accept);
    connect(bb, &QDialogButtonBox::accepted, &dlg, [&, rows] {
        json answers = json::object();
        for (const auto& row : *rows) {
            std::string letters;
            for (size_t i = 0; i < row.opts.size(); ++i) if (row.opts[i]->isChecked()) letters += "ABCDE"[i];
            json item = {{"correct", letters}, {"policy", row.dropped->isChecked() ? "dropped" : "normal"}};
            item["marks"] = row.marks->value() > 0 ? json(row.marks->value()) : json(nullptr);
            answers[std::to_string(row.q)] = item;
        }
        if (guarded(&dlg, [&] { sv_.exams_set_key(id, answers, s(version->currentData().toString())); }))
            QMessageBox::information(&dlg, "UniOMR", "تم حفظ المفتاح");
    });
    dlg.exec();
    refresh();
    emit changed();
}

void ExamsPage::enrol() {
    const long long id = currentId();
    if (!id) return;
    guarded(this, [&] {
        const json facets = sv_.students_facets();
        QStringList choices = {"كل الطلاب"};
        std::vector<std::string> depts;
        for (const auto& d : facets["departments"]) { choices << ("قسم: " + jq(d)); depts.push_back(d.get<std::string>()); }
        bool ok = false;
        const QString pick = QInputDialog::getItem(this, "تسجيل الطلاب", QString("اختر من يُسجَّل في الامتحان (%1 طالب):").arg(facets["total"].get<long long>()), choices, 0, false, &ok);
        if (!ok) return;
        const int idx = static_cast<int>(choices.indexOf(pick));
        json opts = idx == 0 ? json{{"all_students", true}} : json{{"department", depts[idx - 1]}};
        const json r = sv_.exams_enrol(id, opts);
        QMessageBox::information(this, "UniOMR", QString("أُضيف %1 طالب. المسجّلون الآن: %2").arg(r["added"].get<long long>()).arg(r["enrolled"].get<long long>()));
        refresh();
    });
}

void ExamsPage::duplicate() {
    const long long id = currentId();
    if (id && guarded(this, [&] { sv_.exams_duplicate(id); })) { refresh(); emit changed(); }
}

void ExamsPage::remove() {
    const long long id = currentId();
    if (!id) return;
    if (QMessageBox::question(this, "حذف الامتحان", "سيُحذف الامتحان مع أوراقه ونتائجه. متأكد؟") != QMessageBox::Yes) return;
    if (guarded(this, [&] { sv_.exams_delete(id); })) { refresh(); emit changed(); }
}
