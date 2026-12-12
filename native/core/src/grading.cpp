#include "uniomr/services.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <map>
#include <array>
#include <set>

namespace uniomr {
using nlohmann::json;

namespace {
double round_to(double v, int digits) { const double m = std::pow(10.0, digits); return std::nearbyint(v * m) / m; }
double num(const json& v, double dflt = 0) { return v.is_number() ? v.get<double>() : dflt; }
std::string str(const json& v) { return v.is_string() ? v.get<std::string>() : ""; }
std::string lower(std::string s) { for (auto& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c))); return s; }
std::string place(size_t n) { std::string s; for (size_t i = 0; i < n; ++i) s += i ? ",?" : "?"; return s; }
}  // namespace

std::string grade_for(double percentage, const json& scale) {
    std::vector<json> sorted(scale.begin(), scale.end());
    std::stable_sort(sorted.begin(), sorted.end(), [](const json& a, const json& b) { return num(a["min"]) > num(b["min"]); });
    for (const auto& s : sorted)
        if (percentage + 1e-9 >= num(s["min"])) return str(s["grade"]);
    return "";
}

json effective_answer(const json& row) {
    if (!row["final_answer"].is_null()) return row["final_answer"];
    const std::string f = str(row["flag"]);
    if (f == "ok" || f == "blank" || f == "multiple") return row["detected"];
    return nullptr;
}

std::pair<std::string, double> score_answer(const std::string& answer, const std::string& key, double marks, const json& exam, const std::string& policy) {
    if (policy == "everyone") return {"correct", marks};
    const double neg = num(exam["negative_marking"]);
    if (answer.empty()) return {"blank", str(exam["unanswered_policy"]) == "negative" ? -neg : 0.0};
    // Python's len() counts characters; answers are A-E letters, so bytes are the same.
    if (answer.size() > 1) return {"multiple", str(exam["multi_mark_policy"]) == "wrong" ? -neg : 0.0};
    if (key.find(answer) != std::string::npos) return {"correct", marks};
    return {"incorrect", -neg};
}

json Services::key_rows(long long exam_id, const std::string& version) {
    json out = json::object();
    for (const auto& r : db.all("SELECT * FROM answer_keys WHERE exam_id = ? AND version = ? AND (correct_options != '' OR policy != 'normal')",
                                {exam_id, version.empty() ? "A" : version}))
        out[std::to_string(r["question_no"].get<long long>())] = {{"correct", r["correct_options"]}, {"marks", r["marks"]}, {"policy", r["policy"]}};
    return out;
}

json Services::paper_version(const json& paper, const json& exam) {
    const auto ids = group_ids(exam);
    if (ids.size() == 1) return ids[0];
    const std::string v = str(paper["exam_version"]);
    return std::find(ids.begin(), ids.end(), v) != ids.end() ? json(v) : json(nullptr);
}

json Services::grade_paper(long long paper_id) {
    const json paper = db.one("SELECT * FROM scanned_papers WHERE id = ?", {paper_id});
    if (paper.is_null()) throw ServiceError("not_found", "Paper not found");
    const json exam = db.one("SELECT * FROM exams WHERE id = ?", {paper["exam_id"]});
    const std::string status = str(paper["status"]);
    const bool allowed = status == "processed" || status == "approved" || (num(exam["grade_review"]) != 0 && status == "needs_review");
    auto drop = [&] { db.execute("DELETE FROM results WHERE paper_id = ?", {paper_id}); return json(nullptr); };
    // Scores exist only once the user pressed "Grade" for this exam.
    if (exam["graded_at"].is_null() || !allowed) return drop();
    const json version = paper_version(paper, exam);
    if (version.is_null()) return drop();

    const json keys = key_rows(exam["id"].get<long long>(), version.get<std::string>());
    std::map<long long, json> rows;
    for (const auto& r : db.all("SELECT * FROM recognized_answers WHERE paper_id = ?", {paper_id})) rows[r["question_no"].get<long long>()] = r;
    long long correct = 0, incorrect = 0, unanswered = 0;
    double score = 0, max_score = 0;
    std::vector<std::pair<long long, json>> ordered;  // Python dict order = ascending question_no from the SQL
    for (auto it = keys.begin(); it != keys.end(); ++it) ordered.push_back({std::atoll(it.key().c_str()), it.value()});
    std::sort(ordered.begin(), ordered.end(), [](auto& a, auto& b) { return a.first < b.first; });
    for (const auto& [q, k] : ordered) {
        if (str(k["policy"]) == "dropped") continue;  // cancelled: not in score or maximum
        const double m = k["marks"].is_null() ? num(exam["marks_per_question"]) : num(k["marks"]);
        max_score += m;
        std::string ans;
        const auto rit = rows.find(q);
        if (rit != rows.end()) { const json e = effective_answer(rit->second); ans = e.is_null() ? "" : str(e); }
        const auto [outcome, pts] = score_answer(ans, str(k["correct"]), m, exam, str(k["policy"]));
        score += pts;
        if (outcome == "correct") ++correct;
        else if (outcome == "blank") ++unanswered;
        else ++incorrect;
    }
    const double bonus = num(exam["bonus_marks"]);
    if (bonus != 0 && max_score != 0) score = std::min(score + bonus, max_score);
    if (num(exam["allow_negative_total"]) == 0) score = std::max(0.0, score);
    const double pct = max_score != 0 ? round_to(100.0 * score / max_score, 2) : 0.0;
    const std::string scale_text = str(exam["grading_scale_json"]);
    const std::string grade = grade_for(pct, json::parse(scale_text.empty() ? "[]" : scale_text));
    db.execute(R"(INSERT INTO results(paper_id, exam_id, student_id, correct, incorrect, unanswered, score, max_score, percentage, grade, computed_at, exam_version)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                  ON CONFLICT(paper_id) DO UPDATE SET student_id=excluded.student_id, correct=excluded.correct,
                    incorrect=excluded.incorrect, unanswered=excluded.unanswered, score=excluded.score,
                    max_score=excluded.max_score, percentage=excluded.percentage, grade=excluded.grade, computed_at=excluded.computed_at,
                    exam_version=excluded.exam_version)",
               {paper_id, exam["id"], paper["student_id"], correct, incorrect, unanswered, round_to(score, 3), max_score, pct, grade, utcnow(), version});
    return {{"correct", correct}, {"incorrect", incorrect}, {"unanswered", unanswered}, {"score", round_to(score, 3)}, {"max_score", max_score}, {"percentage", pct}, {"grade", grade}};
}

json Services::exams_grade(long long id, bool include_review) {
    const auto t0 = std::chrono::steady_clock::now();
    const json exam = exam_row(id);
    db.execute("UPDATE exams SET graded_at = ?, grade_review = ? WHERE id = ?", {utcnow(), include_review ? 1 : 0, id});
    long long graded = 0;
    const json papers = db.all("SELECT id FROM scanned_papers WHERE exam_id = ?", {id});
    db.transaction([&] { for (const auto& p : papers) if (!grade_paper(p["id"].get<long long>()).is_null()) ++graded; });
    const json s = results_summary(id);
    return {{"graded", graded}, {"papers", papers.size()}, {"review_left", s["papers"]["review"]}, {"failed", s["papers"]["failed"]},
            {"mean", s["mean"]}, {"pass_rate", s["pass_rate"]}, {"highest", s["highest"]},
            {"seconds", round_to(std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count(), 2)}};
}

json Services::results_recompute(long long id) {
    const json papers = db.all("SELECT id FROM scanned_papers WHERE exam_id = ?", {id});
    db.transaction([&] { for (const auto& p : papers) grade_paper(p["id"].get<long long>()); });
    return {{"recomputed", papers.size()}};
}

json Services::results_list(long long exam_id, const std::string& search, const std::string& department) {
    json rows = db.all(R"(SELECT r.*, p.student_number_read, p.sheet_serial, p.status, s.student_number, s.full_name,
                                 s.department, s.stage, s.section
                          FROM results r JOIN scanned_papers p ON p.id = r.paper_id
                          LEFT JOIN students s ON s.id = r.student_id
                          WHERE r.exam_id = ? ORDER BY r.score DESC, s.full_name)", {exam_id});
    // Competition ranking (1, 2, 2, 4) over the whole exam, before filtering.
    long long rank = 0, i = 0;
    json prev = nullptr;
    for (auto& r : rows) {
        ++i;
        if (r["score"] != prev) { rank = i; prev = r["score"]; }
        r["rank"] = rank;
    }
    json out = json::array();
    const std::string s = lower(search);
    for (const auto& r : rows) {
        if (!search.empty()) {
            const std::string num_text = !str(r["student_number"]).empty() ? str(r["student_number"]) : str(r["student_number_read"]);
            if (lower(str(r["full_name"])).find(s) == std::string::npos && num_text.find(s) == std::string::npos) continue;
        }
        if (!department.empty() && str(r["department"]) != department) continue;
        out.push_back(r);
    }
    return out;
}

json Services::results_summary(long long exam_id) {
    const json exam = exam_row(exam_id);
    const json rows = db.all("SELECT percentage, score, max_score, grade FROM results WHERE exam_id = ?", {exam_id});
    std::vector<double> pcts;
    for (const auto& r : rows) pcts.push_back(num(r["percentage"]));
    const std::string scale_text = str(exam["grading_scale_json"]);
    const json scale = json::parse(scale_text.empty() ? "[]" : scale_text);
    std::vector<std::pair<std::string, long long>> dist;
    auto bump = [&](const std::string& g) {
        for (auto& d : dist) if (d.first == g) { ++d.second; return; }
        dist.push_back({g, 1});
    };
    for (const auto& sc : scale) if (std::none_of(dist.begin(), dist.end(), [&](auto& d) { return d.first == str(sc["grade"]); })) dist.push_back({str(sc["grade"]), 0});
    for (const auto& r : rows) bump(str(r["grade"]));
    std::array<long long, 10> hist{};
    for (double p : pcts) hist[std::min(9, static_cast<int>(std::floor(p / 10)))]++;
    const json papers = db.one(R"(SELECT COUNT(*) AS total, SUM(status='needs_review') AS review, SUM(status='failed') AS failed,
                                         SUM(status='pending') AS pending FROM scanned_papers WHERE exam_id = ?)", {exam_id});
    json pc = json::object();
    for (const char* k : {"total", "review", "failed", "pending"}) pc[k] = papers[k].is_null() ? json(0) : papers[k];

    json out = {{"graded", rows.size()}, {"papers", pc},
                {"enrolled", db.scalar("SELECT COUNT(*) FROM exam_students WHERE exam_id = ?", {exam_id})},
                {"absent", db.scalar(R"(SELECT COUNT(*) FROM exam_students es WHERE es.exam_id = ? AND NOT EXISTS
                                        (SELECT 1 FROM scanned_papers p WHERE p.exam_id = es.exam_id AND p.student_id = es.student_id))", {exam_id})},
                {"max_score", rows.empty() ? json(nullptr) : rows[0]["max_score"]},
                {"pass_percentage", exam["pass_percentage"]}};
    if (pcts.empty()) {
        for (const char* k : {"mean", "median", "stdev", "highest", "lowest", "pass_rate"}) out[k] = nullptr;
    } else {
        const double n = static_cast<double>(pcts.size());
        double sum = 0;
        for (double p : pcts) sum += p;
        const double mean = sum / n;
        std::vector<double> sorted = pcts;
        std::sort(sorted.begin(), sorted.end());
        const double median = sorted.size() % 2 ? sorted[sorted.size() / 2] : (sorted[sorted.size() / 2 - 1] + sorted[sorted.size() / 2]) / 2;
        double var = 0;
        for (double p : pcts) var += (p - mean) * (p - mean);
        long long passed = 0;
        for (double p : pcts) if (p >= num(exam["pass_percentage"])) ++passed;
        out["mean"] = round_to(mean, 2);
        out["median"] = round_to(median, 2);
        out["stdev"] = pcts.size() > 1 ? json(round_to(std::sqrt(var / n), 2)) : json(nullptr);
        out["highest"] = sorted.back();
        out["lowest"] = sorted.front();
        out["pass_rate"] = round_to(100.0 * static_cast<double>(passed) / n, 1);
    }
    out["grade_distribution"] = json::array();
    for (const auto& d : dist) out["grade_distribution"].push_back({{"grade", d.first}, {"count", d.second}});
    out["histogram"] = json::array();
    for (int i = 0; i < 10; ++i) out["histogram"].push_back({{"from", i * 10}, {"to", i * 10 + 10}, {"count", hist[i]}});
    return out;
}

json Services::results_question_stats(long long exam_id, const std::string& version_in) {
    const json exam = exam_row(exam_id);
    std::string version = version_in.empty() ? group_ids(exam)[0] : version_in.substr(0, 1);
    version[0] = static_cast<char>(std::toupper(static_cast<unsigned char>(version[0])));
    const json krows = key_rows(exam_id, version);
    const json papers = db.all("SELECT r.paper_id, r.score FROM results r WHERE r.exam_id = ? AND COALESCE(r.exam_version, ?) = ? ORDER BY r.score DESC",
                               {exam_id, group_ids(exam)[0], version});
    const size_t n = papers.size();
    const size_t k = n >= 4 ? std::max<size_t>(1, static_cast<size_t>(std::ceil(n * 0.27))) : 0;
    std::set<long long> upper, lower_set;
    for (size_t i = 0; i < k; ++i) upper.insert(papers[i]["paper_id"].get<long long>());
    for (size_t i = n - k; k && i < n; ++i) lower_set.insert(papers[i]["paper_id"].get<long long>());
    std::map<long long, std::vector<std::pair<long long, std::string>>> answers;
    if (n) {
        json ids = json::array();
        for (const auto& p : papers) ids.push_back(p["paper_id"]);
        for (const auto& r : db.all("SELECT * FROM recognized_answers WHERE paper_id IN (" + place(n) + ")", ids)) {
            const json e = effective_answer(r);
            answers[r["question_no"].get<long long>()].push_back({r["paper_id"].get<long long>(), e.is_null() ? "" : str(e)});
        }
    }
    std::map<long long, size_t> n_opts;
    const json lay = db.one("SELECT layout_json FROM sheet_layouts WHERE id = ?", {exam["layout_ref"]});
    if (!lay.is_null()) {
        const json parsed = json::parse(str(lay["layout_json"]));  // keep alive: a range-for over a temporary would dangle
        for (const auto& q : parsed["answers"]) n_opts[q["question"].get<long long>()] = q["options"].size();
    }
    std::set<long long> qs;
    if (!n_opts.empty()) for (auto& [q, _] : n_opts) qs.insert(q);
    else for (auto& [q, _] : answers) qs.insert(q);

    json out = json::array();
    for (long long q : qs) {
        const std::string qk = std::to_string(q);
        const std::string key = krows.contains(qk) ? str(krows[qk]["correct"]) : "";
        const std::string policy = krows.contains(qk) ? str(krows[qk]["policy"]) : "normal";
        const auto& lst = answers[q];
        const long long total = static_cast<long long>(lst.size());
        std::map<char, long long> counts;
        const size_t no = n_opts.count(q) ? n_opts[q] : 5;
        for (size_t i = 0; i < no; ++i) counts["ABCDE"[i]] = 0;
        long long blank = 0, multi = 0, correct = 0, cu = 0, cl = 0;
        for (const auto& [pid, a] : lst) {
            if (a.empty()) ++blank;
            else if (a.size() > 1) ++multi;
            else {
                counts[a[0]]++;
                if (key.find(a) != std::string::npos && policy == "normal") { ++correct; cu += upper.count(pid); cl += lower_set.count(pid); }
            }
        }
        const bool keyed = !key.empty() && policy == "normal";
        const bool has_p = total && keyed;
        const double p = has_p ? static_cast<double>(correct) / static_cast<double>(total) : 0;
        char top_letter = 0;
        long long top_count = 0;
        for (const auto& [L, c] : counts) if (key.find(L) == std::string::npos && c > top_count) { top_count = c; top_letter = L; }
        auto pct1 = [&](long long c) { return total ? round_to(100.0 * static_cast<double>(c) / static_cast<double>(total), 1) : 0.0; };
        json opts = json::array();
        for (const auto& [L, c] : counts) opts.push_back({{"letter", std::string(1, L)}, {"count", c}, {"pct", pct1(c)}, {"is_key", key.find(L) != std::string::npos}});
        out.push_back({{"question", q}, {"key", key}, {"responses", total}, {"policy", policy},
                       {"p", has_p ? json(round_to(p, 3)) : json(nullptr)},
                       {"discrimination", k && keyed ? json(round_to(static_cast<double>(cu - cl) / static_cast<double>(k), 3)) : json(nullptr)},
                       {"difficulty", !has_p ? json(nullptr) : json(p < 0.25 ? "very_hard" : p < 0.5 ? "hard" : p < 0.8 ? "moderate" : "easy")},
                       {"options", opts}, {"blank_pct", pct1(blank)}, {"multiple_pct", pct1(multi)},
                       {"incorrect_pct", total && !key.empty() ? json(pct1(total - correct - blank)) : json(nullptr)},
                       {"most_common_wrong", top_letter ? json{{"letter", std::string(1, top_letter)}, {"pct", pct1(top_count)}} : json(nullptr)}});
    }
    return out;
}

json Services::results_student(long long paper_id) {
    const json paper = db.one(R"(SELECT p.*, s.full_name, s.student_number, s.department, s.stage, s.section
                                 FROM scanned_papers p LEFT JOIN students s ON s.id = p.student_id WHERE p.id = ?)", {paper_id});
    if (paper.is_null()) throw ServiceError("not_found", "Paper not found");
    const json exam = db.one("SELECT * FROM exams WHERE id = ?", {paper["exam_id"]});
    const json pv = paper_version(paper, exam);
    const std::string version = pv.is_null() ? group_ids(exam)[0] : pv.get<std::string>();
    const json keys = key_rows(exam["id"].get<long long>(), version);
    json items = json::array();
    for (const auto& r : db.all("SELECT * FROM recognized_answers WHERE paper_id = ? ORDER BY question_no", {paper_id})) {
        const std::string qk = std::to_string(r["question_no"].get<long long>());
        const json k = keys.contains(qk) ? keys[qk] : json{{"correct", ""}, {"marks", nullptr}, {"policy", "normal"}};
        const std::string key = str(k["correct"]), policy = str(k["policy"]);
        const json ans = effective_answer(r);
        json outcome = nullptr;
        double pts = 0;
        if (policy == "dropped") { outcome = "dropped"; }
        else if ((!key.empty() || policy == "everyone") && !ans.is_null()) {
            const auto sc = score_answer(str(ans), key, k["marks"].is_null() ? num(exam["marks_per_question"]) : num(k["marks"]), exam, policy);
            outcome = sc.first;
            pts = sc.second;
        }
        items.push_back({{"question", r["question_no"]}, {"answer", ans}, {"key", key}, {"outcome", outcome}, {"points", pts},
                         {"corrected", num(r["corrected"]) != 0}, {"policy", policy}});
    }
    return {{"paper", paper}, {"result", db.one("SELECT * FROM results WHERE paper_id = ?", {paper_id})},
            {"exam", {{"id", exam["id"]}, {"name", exam["name"]}}}, {"answers", items}, {"version", version}};
}

}  // namespace uniomr
