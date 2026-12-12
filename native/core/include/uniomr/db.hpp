// SQLite access with the same forward-only migrations as the Python engine
// (the .sql files are read from engine/uniomr/db at build time), so a database
// created by either version opens in the other.
#pragma once
#include <nlohmann/json.hpp>
#include <filesystem>
#include <functional>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>

struct sqlite3;

namespace uniomr {

class ServiceError : public std::runtime_error {
public:
    ServiceError(std::string code, const std::string& message, nlohmann::json data = nullptr)
        : std::runtime_error(message), code_(std::move(code)), data_(std::move(data)) {}
    const std::string& code() const { return code_; }
    const nlohmann::json& data() const { return data_; }
private:
    std::string code_;
    nlohmann::json data_;
};

/// UTF-8 <-> filesystem path (Arabic file names on Windows).
inline std::filesystem::path path_from_utf8(const std::string& s) { return std::filesystem::path(reinterpret_cast<const char8_t*>(s.c_str())); }
inline std::string path_to_utf8(const std::filesystem::path& p) { const auto u = p.u8string(); return std::string(u.begin(), u.end()); }

std::string utcnow();  // 2026-01-31T12:00:00+00:00

class Database {
public:
    explicit Database(const std::filesystem::path& path);  // ":memory:" works too
    ~Database();
    Database(const Database&) = delete;
    Database& operator=(const Database&) = delete;

    int schema_version();
    /// Run a statement. Params are JSON scalars (null, int, double, string, bool). Returns rows changed.
    long long execute(const std::string& sql, const nlohmann::json& params = nlohmann::json::array());
    long long last_insert_id() const;
    /// Rows as an array of objects (like Python's dict(row)).
    nlohmann::json all(const std::string& sql, const nlohmann::json& params = nlohmann::json::array());
    nlohmann::json one(const std::string& sql, const nlohmann::json& params = nlohmann::json::array());  // null if none
    nlohmann::json scalar(const std::string& sql, const nlohmann::json& params = nlohmann::json::array());
    void transaction(const std::function<void()>& body);  // BEGIN IMMEDIATE ... COMMIT / ROLLBACK on throw
    void log(const std::string& level, const std::string& source, const std::string& message, const nlohmann::json& context = nullptr);

private:
    void migrate();
    sqlite3* db_ = nullptr;
    std::recursive_mutex mu_;
    int tx_depth_ = 0;
};

}  // namespace uniomr
