#include "uniomr/services.hpp"

#include <algorithm>
#include <cmath>
#include <regex>
#include <map>
#include <set>

namespace uniomr {
using nlohmann::json;

namespace {
const char* kDefaultScale = R"([{"min":90,"grade":"امتياز / Excellent"},{"min":80,"grade":"جيد جداً / Very good"},{"min":70,"grade":"جيد / Good"},
{"min":60,"grade":"متوسط / Fair"},{"min":50,"grade":"مقبول / Pass"},{"min":0,"grade":"راسب / Fail"}])";

std::string marks(size_t n) { std::string s; for (size_t i = 0; i < n; ++i) s += i ? ",?" : "?"; return s; }
json int_or_null(const json& v) { return v.is_null() ? json(nullptr) : v; }
}  // namespace

// ---------------------------------------------------------------- groups
std::string key_by(const json& exam) {
    const std::string k = exam.value("key_by", std::string("version"));
    return k == "stage" || k == "shift" ? k : "version";
}

std::vector<std::string> group_ids(const json& exam) {
    const int n = exam.contains("versions") && exam["versions"].is_number() ? exam["versions"].get<int>() : 1;
    if (n <= 1) return {"A"};
    const std::string k = key_by(exam);
    const std::string ids = k == "version" ? "ABCD" : k == "stage" ? "1234" : "ME";
    const size_t mx = k == "shift" ? 2 : 4;
    std::vector<std::string> out;
    for (size_t i = 0; i < std::min<size_t>(n, mx); ++i) out.push_back(std::string(1, ids[i]));
    return out;
}

// ---------------------------------------------------------------- helpers
json Services::exam_row(long long id) {
    json row = db.one("SELECT * FROM exams WHERE id = ?", {id});
    if (row.is_null()) throw ServiceError("not_found", "Examination not found");
    return row;
}

json Services::exam_layout(const json& exam) {
    json row = db.one("SELECT layout_json FROM sheet_layouts WHERE id = ?", {exam["layout_ref"]});
    if (row.is_null()) throw ServiceError("no_layout", "The examination has no sheet layout");
    return json::parse(row["layout_json"].get<std::string>());
}

json Services::exam_out(const json& row) {
    json lay = db.one("SELECT layout_id, layout_json FROM sheet_layouts WHERE id = ?", {row["layout_ref"]});
    json by_version = json::object();
    for (const auto& r : db.all("SELECT version, COUNT(*) AS n FROM answer_keys WHERE exam_id = ? AND (correct_options != '' OR policy != 'normal') GROUP BY version", {row["id"]}))
        by_version[r["version"].get<std::string>()] = r["n"];
    json stats = db.one(R"(SELECT COUNT(*) AS papers, SUM(status = 'needs_review') AS review, SUM(status = 'failed') AS failed,
                                  SUM(status IN ('processed','approved')) AS graded FROM scanned_papers WHERE exam_id = ?)", {row["id"]});
    json out = row;
    out["grading_scale"] = json::parse(out.value("grading_scale_json", std::string("[]")).empty() ? "[]" : out["grading_scale_json"].get<std::string>());
    out.erase("grading_scale_json");
    out["layout_id"] = lay.is_null() ? json(nullptr) : lay["layout_id"];
    out["keyed_questions"] = by_version.value("A", 0);
    json versions = json::array();
    if (!lay.is_null()) {
        const json lj = json::parse(lay["layout_json"].get<std::string>());
        if (lj.contains("version_field") && lj["version_field"].is_object())
            for (const auto& o : lj["version_field"]["options"]) versions.push_back(o["value"]);
    }
    out["sheet_versions"] = versions;
    const auto gids = group_ids(row);
    out["version_letters"] = gids;
    out["key_by"] = key_by(row);
    json kbv = json::object();
    for (const auto& g : gids) kbv[g] = by_version.value(g, 0);
    out["keyed_by_version"] = kbv;
    out["corrections"] = db.scalar("SELECT COUNT(*) FROM answer_keys WHERE exam_id = ? AND policy != 'normal'", {row["id"]});
    out["enrolled"] = db.scalar("SELECT COUNT(*) FROM exam_students WHERE exam_id = ?", {row["id"]});
    out["template_name"] = row["template_id"].is_null() ? json(nullptr) : db.scalar("SELECT name FROM templates WHERE id = ?", {row["template_id"]});
    for (const char* k : {"papers", "review", "failed", "graded"}) out[k] = stats.is_null() || stats[k].is_null() ? json(0) : stats[k];
    out["average_percentage"] = db.scalar("SELECT ROUND(AVG(percentage), 2) FROM results WHERE exam_id = ?", {row["id"]});
    return out;
}

json Services::validate_policy(const json& p) {
    json out = json::object(), errors = json::object();
    if (p.contains("name")) {
        out["name"] = clean_str(p["name"], 160);
        if (out["name"].get<std::string>().empty()) errors["name"] = "Required";
    }
    for (auto [k, n] : {std::pair<const char*, size_t>{"description", 1000}, {"exam_code", 40}, {"exam_date", 40}, {"academic_year", 20}, {"term", 40}})
        if (p.contains(k)) out[k] = clean_str(p[k], n);
    if (p.contains("folder_id")) {
        const json& fid = p["folder_id"];
        if (fid.is_null() || (fid.is_string() && fid.get<std::string>().empty()) || (fid.is_number() && fid.get<long long>() == 0)) out["folder_id"] = nullptr;
        else if (!fid.is_number_integer()) errors["folder_id"] = "Invalid folder";
        else {
            out["folder_id"] = fid;
            if (db.scalar("SELECT 1 FROM exam_folders WHERE id = ?", {fid}).is_null()) errors["folder_id"] = "Folder not found";
        }
    }
    if (p.contains("key_by")) {
        const std::string k = p["key_by"].is_string() ? p["key_by"].get<std::string>() : "";
        if (k != "version" && k != "stage" && k != "shift") errors["key_by"] = "Invalid";
        out["key_by"] = k;
    }
    if (p.contains("versions")) {
        const json& v = p["versions"];
        if (!v.is_number() || v.get<double>() < 1 || v.get<double>() > 4) errors["versions"] = "Between 1 and 4";
        else out["versions"] = static_cast<int>(v.get<double>());
    }
    for (auto [k, lo, hi] : {std::tuple<const char*, double, double>{"marks_per_question", 0, 100}, {"negative_marking", 0, 100}, {"pass_percentage", 0, 100}, {"bonus_marks", 0, 1000}}) {
        if (!p.contains(k)) continue;
        double v = 0;
        if (p[k].is_number()) v = p[k].get<double>();
        else if (p[k].is_string()) { char* end = nullptr; const std::string s = p[k].get<std::string>(); v = std::strtod(s.c_str(), &end); if (s.empty() || *end) { errors[k] = "Must be a number"; continue; } }
        else { errors[k] = "Must be a number"; continue; }
        if (v < lo || v > hi) errors[k] = "Must be between " + std::to_string(static_cast<int>(lo)) + " and " + std::to_string(static_cast<int>(hi));
        out[k] = v;
    }
    if (p.contains("unanswered_policy")) {
        const std::string v = p["unanswered_policy"].is_string() ? p["unanswered_policy"].get<std::string>() : "";
        if (v != "zero" && v != "negative") errors["unanswered_policy"] = "Invalid";
        out["unanswered_policy"] = v;
    }
    if (p.contains("multi_mark_policy")) {
        const std::string v = p["multi_mark_policy"].is_string() ? p["multi_mark_policy"].get<std::string>() : "";
        if (v != "wrong" && v != "zero") errors["multi_mark_policy"] = "Invalid";
        out["multi_mark_policy"] = v;
    }
    if (p.contains("allow_negative_total")) out["allow_negative_total"] = p["allow_negative_total"].is_null() || p["allow_negative_total"] == false || p["allow_negative_total"] == 0 ? 0 : 1;
    if (p.contains("status")) {
        const std::string v = p["status"].is_string() ? p["status"].get<std::string>() : "";
        out["status"] = v == "draft" || v == "active" || v == "closed" ? v : "draft";
    }
    if (p.contains("grading_scale")) {
        const json& scale = p["grading_scale"];
        if (!scale.is_array() || scale.empty()) errors["grading_scale"] = "At least one grade is required";
        else {
            std::vector<json> clean;
            for (const auto& s : scale) {
                if (!s.is_object() || !s.contains("min") || !s["min"].is_number()) { errors["grading_scale"] = "Each grade needs a minimum percentage and a name"; continue; }
                clean.push_back({{"min", std::max(0.0, std::min(100.0, s["min"].get<double>()))}, {"grade", clean_str(s.value("grade", json(nullptr)), 60)}});
            }
            std::stable_sort(clean.begin(), clean.end(), [](const json& a, const json& b) { return a["min"].get<double>() > b["min"].get<double>(); });
            out["grading_scale_json"] = json(clean).dump();
        }
    }
    if (!errors.empty()) throw ServiceError("validation", "Please correct the highlighted fields", errors);
    return out;
}

// ---------------------------------------------------------------- folders
json Services::folders_list() {
    return db.all(R"(SELECT f.id, f.name, f.parent_id, f.created_at,
                            (SELECT COUNT(*) FROM exams e WHERE e.folder_id = f.id) AS exams,
                            (SELECT COUNT(*) FROM exams e WHERE e.folder_id = f.id AND e.status != 'closed') AS active
                     FROM exam_folders f ORDER BY f.name COLLATE NOCASE)");
}

json Services::folders_save(const std::string& name_in, long long id, long long parent_id) {
    const std::string name = clean_str(name_in, 80);
    if (name.empty()) throw ServiceError("validation", "A folder needs a name", {{"name", "Required"}});
    long long fid = id;
    if (id) {
        if (db.scalar("SELECT 1 FROM exam_folders WHERE id = ?", {id}).is_null()) throw ServiceError("not_found", "Folder not found");
        db.execute("UPDATE exam_folders SET name = ? WHERE id = ?", {name, id});
    } else {
        db.execute("INSERT INTO exam_folders(name, parent_id, created_at) VALUES (?,?,?)", {name, parent_id ? json(parent_id) : json(nullptr), utcnow()});
        fid = db.last_insert_id();
    }
    for (const auto& f : folders_list()) if (f["id"].get<long long>() == fid) return f;
    return nullptr;
}

json Services::folders_delete(long long id) {
    const auto n = db.scalar("SELECT COUNT(*) FROM exams WHERE folder_id = ?", {id});
    db.execute("UPDATE exams SET folder_id = NULL WHERE folder_id = ?", {id});
    db.execute("DELETE FROM exam_folders WHERE id = ?", {id});
    return {{"deleted", true}, {"exams_moved_out", n}};
}

json Services::exams_years() {
    json rows = db.all(R"(SELECT academic_year, term, COUNT(*) AS n, SUM(status = 'closed') AS archived FROM exams
                          GROUP BY academic_year, term ORDER BY academic_year DESC, term)");
    std::set<std::string, std::greater<>> years;
    for (const auto& r : rows) if (!r["academic_year"].get<std::string>().empty()) years.insert(r["academic_year"].get<std::string>());
    return {{"groups", rows}, {"years", json(std::vector<std::string>(years.begin(), years.end()))}};
}

// ---------------------------------------------------------------- CRUD
json Services::exams_list() {
    json out = json::array();
    for (const auto& r : db.all("SELECT * FROM exams ORDER BY academic_year DESC, term, created_at DESC, id DESC")) out.push_back(exam_out(r));
    return out;
}

json Services::exams_get(long long id) { return exam_out(exam_row(id)); }

json Services::exams_create(const std::string& name, const json& layout, const json& params) {
    json in = params;
    in["name"] = name;
    json vals = validate_policy(in);
    if (!layout.contains("layout_id") || !layout.contains("answers")) throw ServiceError("validation", "Not a compiled sheet layout");
    const long long question_count = static_cast<long long>(layout["answers"].size());
    if (question_count < 1 || question_count > 500) throw ServiceError("validation", "A sheet needs between 1 and 500 questions");
    if (!vals.contains("grading_scale_json")) vals["grading_scale_json"] = json::parse(kDefaultScale).dump();
    if (layout.contains("version_field") && layout["version_field"].is_object() && !vals.contains("versions"))
        vals["versions"] = static_cast<long long>(layout["version_field"]["options"].size());
    const std::string now = utcnow();
    long long layout_ref = 0;
    db.transaction([&] {
        const json existing = db.scalar("SELECT id FROM sheet_layouts WHERE layout_id = ?", {layout["layout_id"]});
        if (existing.is_number()) layout_ref = existing.get<long long>();
        else {
            db.execute("INSERT INTO sheet_layouts(layout_id, template_id, layout_json, design_json, profile_json, created_at) VALUES (?,?,?,?,?,?)",
                       {layout["layout_id"], nullptr, layout.dump(), "{}", "{}", now});
            layout_ref = db.last_insert_id();
        }
        vals["layout_ref"] = layout_ref;
        vals["question_count"] = question_count;
        if (!vals.contains("status")) vals["status"] = "active";
        vals["created_at"] = now;
        vals["updated_at"] = now;
        std::string cols, qs;
        json args = json::array();
        for (auto it = vals.begin(); it != vals.end(); ++it) { cols += (cols.empty() ? "" : ", ") + it.key(); qs += qs.empty() ? "?" : ",?"; args.push_back(it.value()); }
        db.execute("INSERT INTO exams(" + cols + ") VALUES (" + qs + ")", args);
    });
    const long long id = db.last_insert_id();
    db.log("info", "exams", "Examination created", {{"exam", id}, {"layout", layout["layout_id"]}});
    return exams_get(id);
}

json Services::exams_update(long long id, const json& params) {
    const json row = exam_row(id);
    json vals = validate_policy(params);
    if (!vals.empty()) {
        std::string sets;
        json args = json::array();
        for (auto it = vals.begin(); it != vals.end(); ++it) { sets += (sets.empty() ? "" : ", ") + it.key() + " = ?"; args.push_back(it.value()); }
        args.push_back(utcnow());
        args.push_back(id);
        db.execute("UPDATE exams SET " + sets + ", updated_at = ? WHERE id = ?", args);
        json now_row = row;
        for (auto it = vals.begin(); it != vals.end(); ++it) now_row[it.key()] = it.value();
        const auto old_ids = group_ids(row), new_ids = group_ids(now_row);
        if (old_ids != new_ids) {
            // Keys follow their position: the first group's key stays the first group's key.
            db.transaction([&] {
                for (size_t i = 0; i < std::min(old_ids.size(), new_ids.size()); ++i) {
                    if (old_ids[i] == new_ids[i]) continue;
                    db.execute("UPDATE OR IGNORE answer_keys SET version = ? WHERE exam_id = ? AND version = ?", {new_ids[i], id, old_ids[i]});
                    db.execute("UPDATE scanned_papers SET exam_version = ? WHERE exam_id = ? AND exam_version = ?", {new_ids[i], id, old_ids[i]});
                }
            });
        }
        if (key_by(now_row) == "stage" && old_ids != new_ids) assign_stage_groups(id);
        static const std::set<std::string> grading = {"marks_per_question", "negative_marking", "unanswered_policy", "multi_mark_policy", "allow_negative_total",
                                                      "grading_scale_json", "pass_percentage", "versions", "bonus_marks", "key_by"};
        for (auto it = vals.begin(); it != vals.end(); ++it)
            if (grading.count(it.key())) { recompute_results(id); break; }
    }
    return exams_get(id);
}

json Services::exams_delete(long long id) {
    const json row = exam_row(id);
    db.execute("DELETE FROM exams WHERE id = ?", {id});
    db.log("warning", "exams", "Examination deleted", {{"exam", id}, {"name", row["name"]}});
    return {{"deleted", true}};
}

json Services::exams_duplicate(long long id, const std::string& name) {
    const json row = exam_row(id);
    const std::string now = utcnow();
    const std::string nm = clean_str(name, 160);
    json cols = json::object();
    for (const char* k : {"description", "exam_code", "exam_date", "template_id", "layout_ref", "question_count", "marks_per_question", "negative_marking",
                          "unanswered_policy", "multi_mark_policy", "grading_scale_json", "pass_percentage", "allow_negative_total", "versions",
                          "bonus_marks", "academic_year", "term", "folder_id"})
        cols[k] = row[k];
    cols["name"] = nm.empty() ? row["name"].get<std::string>() + " (copy)" : nm;
    cols["status"] = "draft";
    cols["created_at"] = now;
    cols["updated_at"] = now;
    long long new_id = 0;
    db.transaction([&] {
        std::string c, q;
        json args = json::array();
        for (auto it = cols.begin(); it != cols.end(); ++it) { c += (c.empty() ? "" : ", ") + it.key(); q += q.empty() ? "?" : ",?"; args.push_back(it.value()); }
        db.execute("INSERT INTO exams(" + c + ") VALUES (" + q + ")", args);
        new_id = db.last_insert_id();
        db.execute("INSERT INTO answer_keys(exam_id, version, question_no, correct_options, marks, policy) SELECT ?, version, question_no, correct_options, marks, policy FROM answer_keys WHERE exam_id = ?", {new_id, id});
        db.execute("INSERT INTO exam_students(exam_id, student_id) SELECT ?, student_id FROM exam_students WHERE exam_id = ?", {new_id, id});
    });
    return exams_get(new_id);
}

// ---------------------------------------------------------------- keys
std::string Services::version_of(const json& exam, const std::string& version) {
    std::string v = version.empty() ? group_ids(exam)[0] : version.substr(0, 1);
    v[0] = static_cast<char>(std::toupper(static_cast<unsigned char>(v[0])));
    const auto ids = group_ids(exam);
    if (std::find(ids.begin(), ids.end(), v) == ids.end()) throw ServiceError("validation", "This examination has no version " + v);
    return v;
}

json Services::exams_get_key(long long id, const std::string& version) {
    const json row = exam_row(id);
    const std::string v = version_of(row, version);
    const json layout = exam_layout(row);
    std::map<long long, json> keys;
    for (const auto& r : db.all("SELECT * FROM answer_keys WHERE exam_id = ? AND version = ?", {id, v})) keys[r["question_no"].get<long long>()] = r;
    json questions = json::array();
    for (const auto& q : layout["answers"]) {
        const long long qn = q["question"].get<long long>();
        const auto it = keys.find(qn);
        json labels = json::array();
        for (const auto& o : q["options"]) labels.push_back(o.value("label", json("")));
        questions.push_back({{"question", qn}, {"options", q["options"].size()}, {"labels", labels},
                             {"correct", it == keys.end() ? json("") : it->second["correct_options"]},
                             {"marks", it == keys.end() ? json(nullptr) : it->second["marks"]},
                             {"policy", it == keys.end() ? json("normal") : it->second["policy"]}});
    }
    return {{"exam_id", id}, {"version", v}, {"versions", group_ids(row)}, {"key_by", key_by(row)}, {"questions", questions}};
}

json Services::exams_set_key(long long id, const json& answers, const std::string& version) {
    const json row = exam_row(id);
    const std::string v = version_of(row, version);
    const json layout = exam_layout(row);
    std::map<long long, size_t> n_opts;
    for (const auto& q : layout["answers"]) n_opts[q["question"].get<long long>()] = q["options"].size();
    std::map<long long, json> current;
    for (const auto& r : db.all("SELECT * FROM answer_keys WHERE exam_id = ? AND version = ?", {id, v})) current[r["question_no"].get<long long>()] = r;
    json errors = json::object();
    struct Clean { long long q; std::string letters; json marks; std::string policy; };
    std::vector<Clean> clean;
    for (auto it = answers.begin(); it != answers.end(); ++it) {
        const long long q = std::atoll(it.key().c_str());
        if (!n_opts.count(q)) { errors[std::to_string(q)] = "Question not on the sheet"; continue; }
        const json* cur = current.count(q) ? &current[q] : nullptr;
        json letters_j, marks_j = cur ? (*cur)["marks"] : json(nullptr);
        std::string policy = cur ? (*cur)["policy"].get<std::string>() : "normal";
        if (it.value().is_object()) {
            letters_j = it.value().contains("correct") ? it.value()["correct"] : (cur ? (*cur)["correct_options"] : json(""));
            if (it.value().contains("marks")) marks_j = it.value()["marks"];
            if (it.value().contains("policy") && it.value()["policy"].is_string() && !it.value()["policy"].get<std::string>().empty()) policy = it.value()["policy"];
        } else letters_j = it.value();
        std::set<char> set;
        for (char ch : letters_j.is_string() ? letters_j.get<std::string>() : std::string())
            if (ch != ' ') set.insert(static_cast<char>(std::toupper(static_cast<unsigned char>(ch))));
        const std::string letters(set.begin(), set.end());
        const std::string qk = std::to_string(q);
        bool bad = letters.size() > 5;
        for (char ch : letters) if (ch < 'A' || ch > 'E' || static_cast<size_t>(ch - 'A') >= n_opts[q]) bad = true;
        if (bad) { errors[qk] = std::string("Use letters A–") + "ABCDE"[n_opts[q] - 1]; continue; }
        if (policy != "normal" && policy != "everyone" && policy != "dropped") { errors[qk] = "Invalid correction"; continue; }
        if (!marks_j.is_null() && !(marks_j.is_string() && marks_j.get<std::string>().empty())) {
            double m = 0;
            if (marks_j.is_number()) m = marks_j.get<double>();
            else if (marks_j.is_string()) { char* end = nullptr; const std::string s = marks_j.get<std::string>(); m = std::strtod(s.c_str(), &end); if (*end) { errors[qk] = "Marks must be 0–100"; continue; } }
            else { errors[qk] = "Marks must be 0–100"; continue; }
            if (m < 0 || m > 100) { errors[qk] = "Marks must be 0–100"; continue; }
            marks_j = m;
        } else marks_j = nullptr;
        clean.push_back({q, letters, marks_j, policy});
    }
    if (!errors.empty()) throw ServiceError("validation", "Some answers are invalid", errors);
    db.transaction([&] {
        for (const auto& c : clean)
            db.execute("INSERT INTO answer_keys(exam_id, version, question_no, correct_options, marks, policy) VALUES (?,?,?,?,?,?) "
                       "ON CONFLICT(exam_id, version, question_no) DO UPDATE SET correct_options = excluded.correct_options, marks = excluded.marks, policy = excluded.policy",
                       {id, v, c.q, c.letters, c.marks, c.policy});
    });
    json changed = json::array();
    for (const auto& c : clean) {
        const auto it = current.find(c.q);
        if (it != current.end() && (it->second["policy"] != c.policy || it->second["correct_options"] != c.letters) && changed.size() < 50) changed.push_back(c.q);
    }
    if (!changed.empty()) db.log("info", "exams", "Answer key corrected", {{"exam", id}, {"version", v}, {"questions", changed}});
    recompute_results(id);
    return exams_get_key(id, v);
}

// ---------------------------------------------------------------- enrolment
json Services::exams_enrol(long long id, const json& o) {
    const json row = exam_row(id);
    std::vector<std::string> where;
    json args = json::array();
    if (o.contains("student_ids") && o["student_ids"].is_array()) {
        if (o["student_ids"].empty()) return exams_get(id);
        where.push_back("id IN (" + marks(o["student_ids"].size()) + ")");
        for (const auto& i : o["student_ids"]) args.push_back(i);
    }
    for (const char* col : {"department", "stage", "section"})
        if (o.contains(col) && o[col].is_string() && !o[col].get<std::string>().empty()) { where.push_back(std::string(col) + " = ?"); args.push_back(o[col]); }
    if (where.empty() && !o.value("all_students", false)) throw ServiceError("invalid", "Choose students or a filter");
    std::string sql = "INSERT OR IGNORE INTO exam_students(exam_id, student_id) SELECT ?, id FROM students";
    for (size_t i = 0; i < where.size(); ++i) sql += (i ? " AND " : " WHERE ") + where[i];
    json full = json::array({row["id"]});
    for (const auto& a : args) full.push_back(a);
    const long long n = db.execute(sql, full);
    json out = exams_get(id);
    out["added"] = n;
    return out;
}

json Services::exams_clear_students(long long id) {
    const json row = exam_row(id);
    long long n = 0, gone = 0;
    db.transaction([&] {
        n = db.execute("DELETE FROM exam_students WHERE exam_id = ?", {id});
        gone = db.execute(R"(DELETE FROM students WHERE id NOT IN (SELECT student_id FROM exam_students)
                             AND id NOT IN (SELECT student_id FROM scanned_papers WHERE student_id IS NOT NULL)
                             AND id NOT IN (SELECT student_id FROM results WHERE student_id IS NOT NULL))");
    });
    json out = exams_get(id);
    out["removed"] = n;
    out["deleted"] = gone;
    return out;
}

json Services::exams_unenrol(long long id, const std::vector<long long>& student_ids) {
    exam_row(id);
    db.transaction([&] { for (auto s : student_ids) db.execute("DELETE FROM exam_students WHERE exam_id = ? AND student_id = ?", {id, s}); });
    return exams_get(id);
}

}  // namespace uniomr
