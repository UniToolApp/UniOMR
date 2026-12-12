#include "uniomr/services.hpp"
#include "uniomr/tablefile.hpp"

#include <algorithm>
#include <map>
#include <set>

namespace uniomr {
using nlohmann::json;

std::string clean_str(const json& v, size_t max_chars) {
    std::string s = v.is_null() ? "" : v.is_string() ? v.get<std::string>() : v.dump();
    auto is_ws = [](const std::string& t, size_t i) { return t[i] == ' ' || t[i] == '\t' || t[i] == '\r' || t[i] == '\n' || t[i] == '\v' || t[i] == '\f'; };
    size_t b = 0, e = s.size();
    for (;;) {
        if (b < e && is_ws(s, b)) ++b;
        else if (e - b >= 2 && s.compare(b, 2, "\xC2\xA0") == 0) b += 2;
        else break;
    }
    for (;;) {
        if (e > b && is_ws(s, e - 1)) --e;
        else if (e - b >= 2 && s.compare(e - 2, 2, "\xC2\xA0") == 0) e -= 2;
        else break;
    }
    s = s.substr(b, e - b);
    size_t chars = 0, i = 0;
    while (i < s.size() && chars < max_chars) {  // cut on UTF-8 character boundaries
        const unsigned char c = static_cast<unsigned char>(s[i]);
        i += c < 0x80 ? 1 : (c >> 5) == 6 ? 2 : (c >> 4) == 14 ? 3 : 4;
        ++chars;
    }
    return s.substr(0, std::min(i, s.size()));
}

namespace {
const char* kFields[] = {"student_number", "full_name", "department", "stage", "section"};

const std::map<std::string, std::set<std::string>>& aliases() {
    static const std::map<std::string, std::set<std::string>> a = {
        {"student_number", {"studentnumber", "studentid", "id", "studentno", "number", "regno", "registrationnumber", "universityid",
                            "الرقمالجامعي", "رقمالطالب", "الرقم", "الرقمالامتحاني", "رقمالقيد", "code", "studentcode", "examcode",
                            "كود", "الكود", "كودالطالب", "رمزالطالب", "الرمز"}},
        {"full_name", {"fullname", "name", "studentname", "الاسم", "اسمالطالب", "الاسمالكامل", "اسمالطالبالكامل"}},
        {"department", {"department", "dept", "القسم", "الفرع"}},
        {"stage", {"stage", "class", "year", "level", "المرحلة", "الصف", "السنة"}},
        {"section", {"section", "group", "الشعبة", "المجموعة"}},
    };
    return a;
}

std::string norm_header(const std::string& h) {
    std::string out;
    for (size_t i = 0; i < h.size(); ++i) {
        const unsigned char c = static_cast<unsigned char>(h[i]);
        if (c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '_' || c == '-' || c == '.' || c == '/') continue;
        if (c == 0xC2 && i + 1 < h.size() && static_cast<unsigned char>(h[i + 1]) == 0xA0) { ++i; continue; }
        out += static_cast<char>(std::tolower(c));
    }
    return out;
}

bool is_id(const std::string& s) {
    return !s.empty() && s.size() <= 14 && std::all_of(s.begin(), s.end(), [](unsigned char c) { return c >= '0' && c <= '9'; });
}

json validate(const std::map<std::string, std::string>& rec) {
    json e = json::object();
    const auto num = rec.find("student_number");
    if (num == rec.end() || !is_id(num->second)) e["student_number"] = "Student number must be 1–14 digits";
    const auto nm = rec.find("full_name");
    if (nm == rec.end() || nm->second.empty()) e["full_name"] = "Name is required";
    return e;
}
}  // namespace

json Services::students_list(const std::string& search, const std::string& department, long long exam_id, int limit) {
    std::string sql = "SELECT s.* FROM students s";
    json args = json::array();
    std::vector<std::string> where;
    if (exam_id) { sql += " JOIN exam_students es ON es.student_id = s.id AND es.exam_id = ?"; args.push_back(exam_id); }
    if (!search.empty()) { where.push_back("(s.student_number LIKE ? OR s.full_name LIKE ?)"); args.push_back("%" + search + "%"); args.push_back("%" + search + "%"); }
    if (!department.empty()) { where.push_back("s.department = ?"); args.push_back(department); }
    for (size_t i = 0; i < where.size(); ++i) sql += (i ? " AND " : " WHERE ") + where[i];
    sql += " ORDER BY s.full_name COLLATE NOCASE LIMIT ?";
    args.push_back(limit);
    return db.all(sql, args);
}

json Services::students_facets() {
    auto col = [&](const char* c) {
        json out = json::array();
        for (const auto& r : db.all(std::string("SELECT DISTINCT ") + c + " FROM students WHERE " + c + " != '' ORDER BY " + c)) out.push_back(r[c]);
        return out;
    };
    return {{"departments", col("department")}, {"stages", col("stage")}, {"sections", col("section")}, {"total", db.scalar("SELECT COUNT(*) FROM students")}};
}

json Services::students_save(const json& student) {
    std::map<std::string, std::string> rec;
    for (const char* f : kFields) rec[f] = clean_str(student.value(f, json(nullptr)), 200);
    json errors = validate(rec);
    const json sid = student.contains("id") ? student["id"] : json(nullptr);
    if (db.scalar("SELECT id FROM students WHERE student_number = ? AND id IS NOT ?", {rec["student_number"], sid}).is_number())
        errors["student_number"] = "Another student already has this number";
    if (!errors.empty()) throw ServiceError("validation", "Please correct the highlighted fields", errors);
    const std::string now = utcnow();
    long long id = 0;
    if (!sid.is_null() && sid.get<long long>() != 0) {
        id = sid.get<long long>();
        if (db.scalar("SELECT 1 FROM students WHERE id = ?", {id}).is_null()) throw ServiceError("not_found", "Student not found");
        db.execute("UPDATE students SET student_number=?, full_name=?, department=?, stage=?, section=?, updated_at=? WHERE id=?",
                   {rec["student_number"], rec["full_name"], rec["department"], rec["stage"], rec["section"], now, id});
    } else {
        db.execute("INSERT INTO students(student_number, full_name, department, stage, section, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
                   {rec["student_number"], rec["full_name"], rec["department"], rec["stage"], rec["section"], now, now});
        id = db.last_insert_id();
    }
    return db.one("SELECT * FROM students WHERE id = ?", {id});
}

json Services::students_delete(const std::vector<long long>& ids) {
    if (!ids.empty()) {
        std::string marks;
        json args = json::array();
        for (auto i : ids) { marks += marks.empty() ? "?" : ",?"; args.push_back(i); }
        if (db.scalar("SELECT COUNT(*) FROM scanned_papers WHERE student_id IN (" + marks + ")", args).get<long long>() > 0)
            throw ServiceError("in_use", "Some students have scanned papers; their records are kept for the results history");
    }
    db.transaction([&] { for (auto i : ids) db.execute("DELETE FROM students WHERE id = ?", {i}); });
    return {{"deleted", ids.size()}};
}

json Services::students_import(const std::string& path, const std::string& mode, bool update_existing, long long enrol_exam_id) {
    return students_import_table(read_table_file(path), mode, update_existing, enrol_exam_id);
}

json Services::students_import_table(const Table& all_rows, const std::string& mode, bool update_existing, long long enrol_exam_id) {
    Table rows;
    for (const auto& r : all_rows)
        if (std::any_of(r.begin(), r.end(), [](const std::string& c) { return !c.empty(); })) rows.push_back(r);
    if (rows.empty()) throw ServiceError("empty", "The file has no rows");
    std::map<std::string, size_t> mapping;
    for (size_t i = 0; i < rows[0].size(); ++i) {
        const std::string n = norm_header(rows[0][i]);
        for (const auto& [field, set] : aliases())
            if (set.count(n) && !mapping.count(field)) mapping[field] = i;
    }
    if (!mapping.count("student_number") || !mapping.count("full_name"))
        throw ServiceError("columns", "Could not find the student number and name columns. Use headers such as “Student ID / الرقم الجامعي” and “Name / الاسم”.", {{"header", rows[0]}});

    std::set<std::string> existing;
    for (const auto& r : db.all("SELECT student_number FROM students")) existing.insert(r["student_number"].get<std::string>());
    std::map<std::string, size_t> seen;
    struct Rec { std::map<std::string, std::string> f; std::string status; };
    std::vector<Rec> records;
    json problems = json::array();
    long long n_new = 0, n_updated = 0, n_skipped = 0;
    for (size_t n = 1; n < rows.size(); ++n) {
        Rec rec;
        for (const char* f : kFields) rec.f[f] = "";
        for (const auto& [f, i] : mapping) rec.f[f] = clean_str(i < rows[n].size() ? rows[n][i] : std::string(), 200);
        json errs = validate(rec.f);
        const std::string& num = rec.f["student_number"];
        if (seen.count(num)) errs["student_number"] = "Duplicate of row " + std::to_string(seen[num]) + " in this file";
        if (!errs.empty()) { problems.push_back({{"row", n + 1}, {"student_number", num}, {"errors", errs}}); continue; }
        seen[num] = n + 1;
        if (existing.count(num)) { rec.status = update_existing ? "update" : "skip"; (update_existing ? n_updated : n_skipped)++; }
        else { rec.status = "new"; ++n_new; }
        records.push_back(std::move(rec));
    }
    json columns = json::object(), sample = json::array();
    for (const auto& [f, i] : mapping) columns[f] = rows[0][i];
    for (size_t i = 0; i < records.size() && i < 10; ++i) {
        json s = json::object();
        for (const auto& [k, v] : records[i].f) s[k] = v;
        s["_status"] = records[i].status;
        sample.push_back(s);
    }
    json cut = json::array();
    for (size_t i = 0; i < problems.size() && i < 200; ++i) cut.push_back(problems[i]);
    json summary = {{"rows", rows.size() - 1}, {"new", n_new}, {"updated", n_updated}, {"skipped", n_skipped}, {"invalid", problems.size()},
                    {"problems", cut}, {"columns", columns}, {"sample", sample}};
    if (mode != "commit") return summary;
    const std::string now = utcnow();
    db.transaction([&] {
        for (const auto& r : records) {
            const auto& f = r.f;
            if (r.status == "new")
                db.execute("INSERT INTO students(student_number, full_name, department, stage, section, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
                           {f.at("student_number"), f.at("full_name"), f.at("department"), f.at("stage"), f.at("section"), now, now});
            else if (r.status == "update")
                db.execute("UPDATE students SET full_name=?, department=?, stage=?, section=?, updated_at=? WHERE student_number=?",
                           {f.at("full_name"), f.at("department"), f.at("stage"), f.at("section"), now, f.at("student_number")});
        }
        if (enrol_exam_id)
            for (const auto& r : records)
                db.execute("INSERT OR IGNORE INTO exam_students(exam_id, student_id) SELECT ?, id FROM students WHERE student_number = ?",
                           {enrol_exam_id, r.f.at("student_number")});
    });
    db.log("info", "students", "Students imported", {{"new", n_new}, {"updated", n_updated}, {"invalid", problems.size()}});
    summary["committed"] = true;
    return summary;
}

}  // namespace uniomr
