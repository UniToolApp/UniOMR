// End-to-end scan test on a corpus dir (layout.json, scanNN.png, expected.json from the Python engine).
// usage: uniomr_scan_e2e <corpus_dir> <out_dir>   -> writes e2e.sqlite3 and e2e.cpp.json for tools/scan_parity.py
#include <uniomr/services.hpp>

#include <chrono>
#include <fstream>
#include <iostream>

using namespace uniomr;
using nlohmann::json;

static int failures = 0;
#define CHECK(c) do { if (!(c)) { ++failures; std::cerr << "FAIL line " << __LINE__ << ": " #c "\n"; } } while (0)

int main(int argc, char** argv) {
    if (argc < 3) { std::cerr << "usage: uniomr_scan_e2e <corpus_dir> <out_dir>\n"; return 2; }
    const std::filesystem::path corpus = argv[1], out = argv[2];
    std::filesystem::create_directories(out);
    std::filesystem::remove(out / "e2e.sqlite3");
    std::ifstream lf(corpus / "layout.json"), ef(corpus / "expected.json");
    const json layout = json::parse(lf), expected = json::parse(ef);

    Database db(out / "e2e.sqlite3");
    Services sv(db);
    sv.scans_dir = out / "scans";
    std::filesystem::remove_all(sv.scans_dir);
    sv.omr_params_set({{"unclear_policy", "ask"}});
    const long long eid = sv.exams_create("e2e", layout)["id"].get<long long>();
    json key = json::object();
    for (const auto& a : expected[0]["answers"]) key[std::to_string(a[0].get<int>())] = a[1].get<std::string>().substr(0, 1);
    sv.exams_set_key(eid, key);
    for (int i = 0; i < 24; ++i)
        if (i != 5 && i != 17)  // two students are not in the list
            sv.students_save({{"student_number", std::to_string(20240000 + i)}, {"full_name", "طالب " + std::to_string(i)}, {"department", i % 2 ? "A" : "B"}});
    sv.exams_enrol(eid, {{"all_students", true}});

    std::vector<std::string> files;
    for (int i = 0; i < 24; ++i) { char b[32]; std::snprintf(b, sizeof b, "scan%02d.png", i); files.push_back(path_to_utf8(corpus / b)); }
    files.push_back(path_to_utf8(corpus / "scan00.png"));  // same image again: must be reported as duplicate
    const auto imp = sv.scan_import(eid, files);
    CHECK(imp["added"].size() == 24 && imp["duplicates"].size() == 1 && imp["errors"].empty());

    std::vector<long long> ids;
    for (const auto& id : imp["added"]) ids.push_back(id.get<long long>());
    const auto t0 = std::chrono::steady_clock::now();
    const auto papers = sv.scan_process_many(ids);
    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    std::cout << "processed " << papers.size() << " pages in " << ms << " ms (" << ms / 24 << " ms/page wall, all cores)\n";
    CHECK(papers.size() == 24);

    sv.exams_grade(eid, true);
    int agree = 0;
    for (size_t i = 0; i < ids.size(); ++i) {
        const json p = sv.scan_paper(ids[i]);
        const json& exp = expected[i];
        bool same = p["paper"]["student_number_read"] == exp["student_id"] && p["answers"].size() == exp["answers"].size();
        for (size_t q = 0; same && q < exp["answers"].size(); ++q) {
            const std::string det = p["answers"][q]["detected"].get<std::string>();
            same = det == exp["answers"][q][1].get<std::string>();
        }
        agree += same;
        const bool known = i != 5 && i != 17;
        CHECK(known ? p["paper"]["student_id"].is_number() : p["paper"]["student_id"].is_null());
        CHECK(known || p["paper"]["flags"].dump().find("student_unknown") != std::string::npos);
        CHECK(!p["result"].is_null());
    }
    CHECK(agree == 24);
    std::cout << "answers+ids identical to Python reader on " << agree << "/24 pages\n";

    // review: resolve one paper, approve, score must be recomputed
    const long long pid = ids[0];
    const double before = sv.scan_paper(pid)["result"]["score"].get<double>();
    sv.scan_review(pid, {{"1", "D"}}, nullptr, false);
    CHECK(sv.scan_paper(pid)["answers"][0]["final_answer"] == "D");
    CHECK(sv.scan_paper(pid)["result"]["score"].get<double>() <= before);
    CHECK(sv.scan_set_cells(pid, {{"1", "A"}})["cells"][0]["k"] == "edited");
    CHECK(sv.scan_delete({ids[23]})["deleted"] == 1);

    json dump = {{"grid", sv.scan_grid(eid)}, {"list", sv.scan_list(eid)}, {"results", sv.results_list(eid)}, {"summary", sv.results_summary(eid)}};
    std::ofstream(out / "e2e.cpp.json") << dump.dump();
    std::cout << (failures ? "FAILED\n" : "scan e2e passed\n");
    return failures ? 1 : 0;
}
