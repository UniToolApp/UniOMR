// Business logic (students, exams) on top of the database; ports of
// engine/uniomr/services/*.py with the same rules, messages and SQL.
#pragma once
#include "uniomr/db.hpp"
#include "uniomr/omr.hpp"

#include <filesystem>

#include <functional>
#include <string>

namespace uniomr {

class Services {
public:
    explicit Services(Database& db) : db(db) { recompute_results = [this](long long id) { results_recompute(id); }; }
    Database& db;
    /// Where imported scans are kept (data_dir/scans/exam_N). Set before scan_import.
    std::filesystem::path scans_dir;

    /// Hook called when marking rules or keys change (grading arrives in phase 2).
    std::function<void(long long exam_id)> recompute_results = [](long long) {};

    // ---- students
    nlohmann::json students_list(const std::string& search = "", const std::string& department = "", long long exam_id = 0, int limit = 5000);
    nlohmann::json students_facets();
    nlohmann::json students_save(const nlohmann::json& student);  // throws ServiceError("validation")
    nlohmann::json students_delete(const std::vector<long long>& ids);
    /// mode "preview" validates only; "commit" writes. `path` is an .xlsx/.csv file.
    nlohmann::json students_import(const std::string& path, const std::string& mode = "preview", bool update_existing = true, long long enrol_exam_id = 0);
    nlohmann::json students_import_table(const std::vector<std::vector<std::string>>& rows, const std::string& mode, bool update_existing, long long enrol_exam_id);

    // ---- exams
    nlohmann::json exams_list();
    nlohmann::json exams_get(long long id);
    /// Locks an already-compiled sheet layout (JSON) into the database and creates the exam on it.
    nlohmann::json exams_create(const std::string& name, const nlohmann::json& layout, const nlohmann::json& params = nlohmann::json::object());
    nlohmann::json exams_update(long long id, const nlohmann::json& params);
    nlohmann::json exams_delete(long long id);
    nlohmann::json exams_duplicate(long long id, const std::string& name = "");
    nlohmann::json exams_get_key(long long id, const std::string& version = "A");
    nlohmann::json exams_set_key(long long id, const nlohmann::json& answers, const std::string& version = "A");
    nlohmann::json exams_enrol(long long id, const nlohmann::json& opts);  // student_ids[], department, stage, section, all_students
    nlohmann::json exams_unenrol(long long id, const std::vector<long long>& student_ids);
    nlohmann::json exams_clear_students(long long id);
    nlohmann::json exams_years();
    nlohmann::json folders_list();
    nlohmann::json folders_save(const std::string& name, long long id = 0, long long parent_id = 0);
    nlohmann::json folders_delete(long long id);

    // ---- grading and results (ports of services/grading.py)
    /// Scores one paper into `results`; returns null when the paper is not gradable yet.
    nlohmann::json grade_paper(long long paper_id);
    nlohmann::json exams_grade(long long exam_id, bool include_review = true);   // the "Grade" button
    nlohmann::json results_recompute(long long exam_id);
    nlohmann::json results_list(long long exam_id, const std::string& search = "", const std::string& department = "");
    nlohmann::json results_summary(long long exam_id);
    nlohmann::json results_question_stats(long long exam_id, const std::string& version = "");
    nlohmann::json results_student(long long paper_id);

    // ---- scanning (ports of services/scanning.py; PDF/QR/reference sheets come later)
    nlohmann::json omr_params_get();
    nlohmann::json omr_params_set(const nlohmann::json& params);
    /// Copies the files into the data folder, de-duplicates by content, creates pending papers.
    nlohmann::json scan_import(long long exam_id, const std::vector<std::string>& paths, const std::string& group = "",
                               const std::function<void(size_t, size_t)>& progress = {});
    nlohmann::json scan_process(long long paper_id);
    /// Recognises papers on all cores; results are stored one by one, in order, on the calling thread.
    nlohmann::json scan_process_many(const std::vector<long long>& paper_ids, const std::function<void(size_t, size_t)>& progress = {});
    nlohmann::json scan_list(long long exam_id, const std::string& status = "");
    nlohmann::json scan_paper(long long paper_id);
    nlohmann::json scan_review(long long paper_id, const nlohmann::json& answers = nullptr, const nlohmann::json& student_number = nullptr,
                               bool approve = true, const nlohmann::json& version = nullptr);
    nlohmann::json scan_set_cells(long long paper_id, const nlohmann::json& answers, const nlohmann::json& student_number = nullptr, const nlohmann::json& version = nullptr);
    nlohmann::json scan_delete(const std::vector<long long>& paper_ids);
    nlohmann::json scan_approve(long long exam_id, const std::vector<long long>* paper_ids = nullptr);
    nlohmann::json scan_rematch(long long exam_id);
    nlohmann::json scan_apply_unclear(long long exam_id);
    nlohmann::json scan_grid(long long exam_id, const std::vector<long long>* paper_ids = nullptr);

private:
    struct Outcome { bool ok = false; std::string code, message; SheetResult result; };
    static Outcome recognize(const std::string& source_file, int page_index, const Layout& layout, const ReadParams& params);
    nlohmann::json store_outcome(const nlohmann::json& paper, const nlohmann::json& exam, const Outcome& out);
    nlohmann::json match_student(const std::string& number, long long exam_id);
    std::vector<std::string> duplicate_flags(long long paper_id, long long exam_id, const nlohmann::json& serial, const nlohmann::json& student_id);
    void assign_stage_groups(long long exam_id);
    ReadParams read_params();
    nlohmann::json exam_row(long long id);
    nlohmann::json exam_out(const nlohmann::json& row);
    nlohmann::json validate_policy(const nlohmann::json& p);
    nlohmann::json exam_layout(const nlohmann::json& exam);
    nlohmann::json paper_version(const nlohmann::json& paper, const nlohmann::json& exam);
    nlohmann::json key_rows(long long exam_id, const std::string& version);
    std::string version_of(const nlohmann::json& exam, const std::string& version);
};

// helpers shared with tests
std::string clean_str(const nlohmann::json& v, size_t max_chars = 200);
std::vector<std::string> group_ids(const nlohmann::json& exam);
std::string key_by(const nlohmann::json& exam);
std::string stage_group(const std::string& stage);  // "المرحلة الثالثة" / "3" -> "3", or ""
std::string sha256_hex(const std::string& data);
std::string sha256_file(const std::filesystem::path& path);
std::string grade_for(double percentage, const nlohmann::json& scale);
/// Final answer of a recognised row; null = unresolved (needs review).
nlohmann::json effective_answer(const nlohmann::json& row);
/// outcome: correct | incorrect | blank | multiple
std::pair<std::string, double> score_answer(const std::string& answer, const std::string& key, double marks, const nlohmann::json& exam, const std::string& policy = "normal");

}  // namespace uniomr
