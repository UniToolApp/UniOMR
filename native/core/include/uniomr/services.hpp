// Business logic (students, exams) on top of the database; ports of
// engine/uniomr/services/*.py with the same rules, messages and SQL.
#pragma once
#include "uniomr/db.hpp"

#include <functional>
#include <string>

namespace uniomr {

class Services {
public:
    explicit Services(Database& db) : db(db) {}
    Database& db;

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

private:
    nlohmann::json exam_row(long long id);
    nlohmann::json exam_out(const nlohmann::json& row);
    nlohmann::json validate_policy(const nlohmann::json& p);
    nlohmann::json exam_layout(const nlohmann::json& exam);
    std::string version_of(const nlohmann::json& exam, const std::string& version);
};

// helpers shared with tests
std::string clean_str(const nlohmann::json& v, size_t max_chars = 200);
std::vector<std::string> group_ids(const nlohmann::json& exam);
std::string key_by(const nlohmann::json& exam);

}  // namespace uniomr
