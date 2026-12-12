// Database, import and exam-service tests. Run from native/tests (fixtures in data/).
// With argv[1] the database is written to that file, so Python can open it (interop check).
#include <uniomr/services.hpp>
#include <uniomr/tablefile.hpp>

#include <fstream>
#include <iostream>

using namespace uniomr;
using nlohmann::json;

static int failures = 0;
#define CHECK(c) do { if (!(c)) { ++failures; std::cerr << "FAIL line " << __LINE__ << ": " #c "\n"; } } while (0)
#define CHECK_THROWS(code_, expr) do { bool ok_ = false; try { expr; } catch (const ServiceError& e_) { ok_ = e_.code() == code_; } if (!ok_) { ++failures; std::cerr << "FAIL line " << __LINE__ << ": expected " code_ "\n"; } } while (0)

int main(int argc, char** argv) {
    const std::filesystem::path file = argc > 1 ? argv[1] : ":memory:";
    if (file != ":memory:") { std::filesystem::remove(file); }
    Database db(file);
    Services sv(db);
    CHECK(db.schema_version() == 6);

    // ---- table reading
    const auto xl = read_table_file("data/students.xlsx");
    CHECK(xl.size() == 8);                       // first sheet only: header + 7 rows
    CHECK(xl[0][0] == "Name" && xl[0][1] == "Code");
    CHECK(xl[1][0] == "أحمد علي حسن" && xl[1][1] == "20240001");   // numbers without ".0"
    CHECK(xl[4][0] == "سارة & <تجربة>");          // XML entities
    CHECK(xl[5][1] == "20240005");                // shared-string number
    const auto csv = read_table_file("data/students_cp1256.csv");
    CHECK(csv.size() == 3 && csv[0][0] == "الاسم" && csv[2][0] == "فاطمة" && csv[2][2] == "كهرباء; قوى");

    // ---- students import (header alias "Code")
    auto prev = sv.students_import("data/students.xlsx", "preview");
    CHECK(prev["rows"] == 7 && prev["new"] == 5 && prev["invalid"] == 2);
    CHECK(prev["columns"]["student_number"] == "Code");
    CHECK(sv.students_facets()["total"] == 0);    // preview writes nothing
    auto done = sv.students_import("data/students.xlsx", "commit");
    CHECK(done["committed"] == true && sv.students_facets()["total"] == 5);
    CHECK(sv.students_import("data/students.xlsx", "commit")["updated"] == 5);
    CHECK(sv.students_import("data/students_cp1256.csv", "commit")["new"] == 2);
    CHECK(sv.students_list("كاظم").size() == 1);
    CHECK(sv.students_list("", "", 0, 3).size() == 3);
    CHECK_THROWS("validation", sv.students_save({{"student_number", "12ab"}, {"full_name", ""}}));
    CHECK_THROWS("validation", sv.students_save({{"student_number", "20240001"}, {"full_name", "x"}}));
    auto saved = sv.students_save({{"student_number", "999"}, {"full_name", "طالب جديد"}, {"department", "حاسبات"}});
    CHECK(saved["id"].is_number() && saved["full_name"] == "طالب جديد");

    // ---- exams from a compiled layout
    std::ifstream lf("data/layout10.json");
    const json layout = json::parse(lf);
    auto exam = sv.exams_create("امتحان تجريبي", layout, {{"marks_per_question", 2}, {"academic_year", "2025-2026"}});
    const long long id = exam["id"].get<long long>();
    CHECK(exam["question_count"] == 10 && exam["marks_per_question"] == 2.0 && exam["status"] == "active");
    CHECK(exam["grading_scale"].size() == 6 && exam["layout_id"] == layout["layout_id"]);
    CHECK_THROWS("validation", sv.exams_create("", layout));
    CHECK_THROWS("validation", sv.exams_update(id, {{"marks_per_question", 1000}}));
    CHECK(sv.exams_update(id, {{"name", "اسم جديد"}, {"pass_percentage", 60}})["pass_percentage"] == 60.0);

    long long recomputed = 0;
    sv.recompute_results = [&](long long e) { recomputed = e; };
    auto key = sv.exams_set_key(id, {{"1", "b"}, {"2", "AC"}, {"3", {{"correct", "D"}, {"marks", 3}}}, {"4", {{"policy", "dropped"}}}});
    CHECK(recomputed == id);
    CHECK(key["questions"][0]["correct"] == "B" && key["questions"][1]["correct"] == "AC");
    CHECK(key["questions"][2]["marks"] == 3.0 && key["questions"][3]["policy"] == "dropped");
    CHECK_THROWS("validation", sv.exams_set_key(id, {{"1", "F"}}));
    CHECK_THROWS("validation", sv.exams_set_key(id, {{"99", "A"}}));
    CHECK(sv.exams_get(id)["keyed_questions"] == 4);   // 3 keyed + 1 correction

    CHECK(sv.exams_enrol(id, {{"department", "حاسبات"}})["added"] == 2);
    CHECK(sv.exams_enrol(id, {{"all_students", true}})["enrolled"] == 8);
    CHECK_THROWS("invalid", sv.exams_enrol(id, json::object()));
    auto dup = sv.exams_duplicate(id);
    CHECK(dup["name"] == "اسم جديد (copy)" && dup["status"] == "draft" && dup["enrolled"] == 8 && dup["keyed_questions"] == 4);
    CHECK(sv.exams_list().size() == 2);
    auto f = sv.folders_save("نصف الفصل");
    CHECK(sv.exams_update(id, {{"folder_id", f["id"]}})["folder_id"] == f["id"]);
    CHECK(sv.folders_delete(f["id"].get<long long>())["exams_moved_out"] == 1);
    CHECK(sv.exams_clear_students(dup["id"].get<long long>())["removed"] == 8);
    CHECK(sv.exams_delete(dup["id"].get<long long>())["deleted"] == true);
    CHECK(sv.exams_list().size() == 1);
    CHECK_THROWS("not_found", sv.exams_get(12345));

    std::cout << (failures ? "FAILED\n" : "all service tests passed\n");
    return failures ? 1 : 0;
}
