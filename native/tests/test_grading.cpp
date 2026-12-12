// Builds exams with generated papers, grades them, and dumps results/summary/question stats
// as JSON so tools/grading_parity.py can compare against the Python engine.
#include <uniomr/services.hpp>

#include <fstream>
#include <iostream>

using namespace uniomr;
using nlohmann::json;

static unsigned long long state = 88172645463325252ULL;
static unsigned rnd(unsigned n) { state ^= state << 13; state ^= state >> 7; state ^= state << 17; return static_cast<unsigned>(state % n); }

int main(int argc, char** argv) {
    if (argc < 2) { std::cerr << "usage: uniomr_grading_gen <out_dir>\n"; return 2; }
    const std::filesystem::path out = argv[1];
    std::filesystem::create_directories(out);
    std::ifstream lf("data/layout10.json");
    const json layout = json::parse(lf);
    for (int cfg = 0; cfg < 3; ++cfg) {
        const auto file = out / ("g" + std::to_string(cfg) + ".sqlite3");
        std::filesystem::remove(file);
        {
            Database db(file);
            Services sv(db);
            json params = {{"marks_per_question", cfg == 0 ? 1 : 2.5}, {"negative_marking", cfg == 0 ? 0 : 0.5},
                           {"unanswered_policy", cfg == 2 ? "negative" : "zero"}, {"multi_mark_policy", cfg == 1 ? "zero" : "wrong"},
                           {"bonus_marks", cfg == 2 ? 1.5 : 0}, {"allow_negative_total", cfg == 2}, {"pass_percentage", 55}};
            auto exam = sv.exams_create("exam" + std::to_string(cfg), layout, params);
            const long long eid = exam["id"].get<long long>();
            json key = json::object();
            for (int q = 1; q <= 10; ++q) {
                json item = {{"correct", std::string(1, "ABCD"[rnd(4)])}};
                if (q == 3) item["correct"] = "AC";
                if (q == 5) item["policy"] = "everyone";
                if (q == 9 && cfg != 0) item["policy"] = "dropped";
                if (q == 7) item["marks"] = 4;
                key[std::to_string(q)] = item;
            }
            sv.exams_set_key(eid, key);
            sv.recompute_results = [](long long) {};  // no grading while loading data
            for (int p = 0; p < 40; ++p) {
                const std::string num = std::to_string(1000 + p);
                if (p % 9 != 0) db.execute("INSERT INTO students(student_number, full_name, created_at, updated_at) VALUES (?,?,?,?)", {num, "طالب " + num, utcnow(), utcnow()});
                const json sid = p % 9 != 0 ? db.scalar("SELECT id FROM students WHERE student_number = ?", {num}) : json(nullptr);
                const char* statuses[] = {"processed", "processed", "processed", "approved", "needs_review", "failed", "pending"};
                const std::string status = statuses[rnd(7)];
                db.execute("INSERT INTO scanned_papers(exam_id, source_file, image_sha256, status, student_id, created_at) VALUES (?,?,?,?,?,?)",
                           {eid, "f" + std::to_string(p), "sha" + std::to_string(p), status, sid, utcnow()});
                const long long pid = db.last_insert_id();
                for (int q = 1; q <= 10; ++q) {
                    const unsigned r = rnd(10);
                    std::string detected, flag = "ok";
                    json final_answer = nullptr;
                    if (r < 5) detected = std::string(1, "ABCD"[rnd(4)]);
                    else if (r == 5 || r == 6) flag = "blank";
                    else if (r == 7) { detected = "AB"; flag = "multiple"; }
                    else if (r == 8) { detected = "C"; flag = "ambiguous"; if (rnd(2)) final_answer = std::string(1, "ABCD"[rnd(4)]); }
                    else { detected = "D"; if (rnd(3) == 0) final_answer = ""; }
                    db.execute("INSERT INTO recognized_answers(paper_id, question_no, detected, fill_ratios_json, confidence, flag, final_answer, corrected) VALUES (?,?,?,?,?,?,?,?)",
                               {pid, q, detected, "[]", 0.9, flag, final_answer, final_answer.is_null() ? 0 : 1});
                }
            }
            sv.recompute_results = [&sv](long long id) { sv.results_recompute(id); };
            sv.exams_enrol(eid, {{"all_students", true}});
            // Grade twice with different settings so both code paths (review included/excluded) are exercised.
            sv.exams_grade(eid, cfg != 1);
            json dump = {{"list", sv.results_list(eid)}, {"summary", sv.results_summary(eid)}, {"stats", sv.results_question_stats(eid)}};
            const json one = db.one("SELECT paper_id AS id FROM results LIMIT 1");
            if (!one.is_null()) dump["student"] = sv.results_student(one["id"].get<long long>());
            std::ofstream(out / ("g" + std::to_string(cfg) + ".cpp.json")) << dump.dump();
            std::cout << "config " << cfg << ": graded " << dump["list"].size() << " papers\n";
        }
    }
}
