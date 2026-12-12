#include "uniomr/tablefile.hpp"

#include "uniomr/db.hpp"

#include <zlib.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <map>
#include <optional>

namespace uniomr {
namespace {

// ------------------------------------------------------------------ zip
uint32_t u16(const unsigned char* p) { return p[0] | (p[1] << 8); }
uint32_t u32(const unsigned char* p) { return p[0] | (p[1] << 8) | (p[2] << 16) | (static_cast<uint32_t>(p[3]) << 24); }

struct Zip {
    const std::vector<unsigned char>& d;
    struct Entry { uint32_t method, csize, usize, local; };
    std::map<std::string, Entry> files;

    explicit Zip(const std::vector<unsigned char>& data) : d(data) {
        if (d.size() < 22) throw ServiceError("invalid_file", "Cannot read Excel file: not a zip archive");
        size_t eocd = std::string::npos;
        for (size_t i = d.size() - 22 + 1; i-- > 0 && d.size() - i < 65557;)
            if (u32(&d[i]) == 0x06054b50) { eocd = i; break; }
        if (eocd == std::string::npos) throw ServiceError("invalid_file", "Cannot read Excel file: not a zip archive");
        const uint32_t n = u16(&d[eocd + 10]);
        size_t p = u32(&d[eocd + 16]);
        for (uint32_t i = 0; i < n; ++i) {
            if (p + 46 > d.size() || u32(&d[p]) != 0x02014b50) break;
            const uint32_t nlen = u16(&d[p + 28]), xlen = u16(&d[p + 30]), clen = u16(&d[p + 32]);
            if (p + 46 + nlen > d.size()) break;
            std::string name(reinterpret_cast<const char*>(&d[p + 46]), nlen);
            files[name] = {u16(&d[p + 10]), u32(&d[p + 20]), u32(&d[p + 24]), u32(&d[p + 42])};
            p += 46 + nlen + xlen + clen;
        }
    }
    bool has(const std::string& n) const { return files.count(n) > 0; }
    std::string read(const std::string& name) const {
        const auto it = files.find(name);
        if (it == files.end()) throw ServiceError("invalid_file", "Cannot read Excel file: missing " + name);
        const Entry& e = it->second;
        if (e.local + 30 > d.size() || u32(&d[e.local]) != 0x04034b50) throw ServiceError("invalid_file", "Cannot read Excel file: damaged archive");
        const size_t start = e.local + 30 + u16(&d[e.local + 26]) + u16(&d[e.local + 28]);
        if (start + e.csize > d.size()) throw ServiceError("invalid_file", "Cannot read Excel file: damaged archive");
        if (e.method == 0) return std::string(reinterpret_cast<const char*>(&d[start]), e.csize);
        if (e.method != 8) throw ServiceError("invalid_file", "Cannot read Excel file: unsupported compression");
        std::string out(e.usize, '\0');
        z_stream zs{};
        if (inflateInit2(&zs, -MAX_WBITS) != Z_OK) throw ServiceError("invalid_file", "Cannot read Excel file");
        zs.next_in = const_cast<Bytef*>(&d[start]);
        zs.avail_in = e.csize;
        zs.next_out = reinterpret_cast<Bytef*>(out.data());
        zs.avail_out = e.usize;
        const int rc = inflate(&zs, Z_FINISH);
        inflateEnd(&zs);
        if (rc != Z_STREAM_END) throw ServiceError("invalid_file", "Cannot read Excel file: damaged archive");
        return out;
    }
};

// ------------------------------------------------------------------ tiny XML pull parser
struct Tag { std::string name; std::map<std::string, std::string> attrs; bool open = false, close = false; std::string text; bool is_text = false; };

void append_utf8(std::string& s, uint32_t c) {
    if (c < 0x80) s += static_cast<char>(c);
    else if (c < 0x800) { s += static_cast<char>(0xC0 | (c >> 6)); s += static_cast<char>(0x80 | (c & 0x3F)); }
    else if (c < 0x10000) { s += static_cast<char>(0xE0 | (c >> 12)); s += static_cast<char>(0x80 | ((c >> 6) & 0x3F)); s += static_cast<char>(0x80 | (c & 0x3F)); }
    else { s += static_cast<char>(0xF0 | (c >> 18)); s += static_cast<char>(0x80 | ((c >> 12) & 0x3F)); s += static_cast<char>(0x80 | ((c >> 6) & 0x3F)); s += static_cast<char>(0x80 | (c & 0x3F)); }
}

std::string unescape(const std::string& s) {
    if (s.find('&') == std::string::npos) return s;
    std::string out;
    for (size_t i = 0; i < s.size(); ++i) {
        if (s[i] != '&') { out += s[i]; continue; }
        const size_t e = s.find(';', i);
        if (e == std::string::npos) { out += s[i]; continue; }
        const std::string ent = s.substr(i + 1, e - i - 1);
        if (ent == "amp") out += '&';
        else if (ent == "lt") out += '<';
        else if (ent == "gt") out += '>';
        else if (ent == "quot") out += '"';
        else if (ent == "apos") out += '\'';
        else if (!ent.empty() && ent[0] == '#') {
            const uint32_t c = ent.size() > 1 && (ent[1] == 'x' || ent[1] == 'X') ? static_cast<uint32_t>(std::strtoul(ent.c_str() + 2, nullptr, 16)) : static_cast<uint32_t>(std::strtoul(ent.c_str() + 1, nullptr, 10));
            append_utf8(out, c);
        } else { out += s.substr(i, e - i + 1); }
        i = e;
    }
    return out;
}

std::string local_name(const std::string& n) { const auto c = n.rfind(':'); return c == std::string::npos ? n : n.substr(c + 1); }

template <class F>
void parse_xml(const std::string& x, F&& on) {
    size_t i = 0;
    while (i < x.size()) {
        if (x[i] != '<') {
            const size_t e = x.find('<', i);
            Tag t; t.is_text = true; t.text = unescape(x.substr(i, e == std::string::npos ? std::string::npos : e - i));
            on(t);
            if (e == std::string::npos) break;
            i = e;
            continue;
        }
        if (x.compare(i, 4, "<!--") == 0) { const size_t e = x.find("-->", i); i = e == std::string::npos ? x.size() : e + 3; continue; }
        if (x.compare(i, 9, "<![CDATA[") == 0) {
            const size_t e = x.find("]]>", i);
            Tag t; t.is_text = true; t.text = x.substr(i + 9, (e == std::string::npos ? x.size() : e) - i - 9);
            on(t);
            i = e == std::string::npos ? x.size() : e + 3;
            continue;
        }
        if (x[i + 1] == '?' || x[i + 1] == '!') { const size_t e = x.find('>', i); i = e == std::string::npos ? x.size() : e + 1; continue; }
        size_t e = i + 1;
        char q = 0;
        while (e < x.size() && (q || x[e] != '>')) { if (q) { if (x[e] == q) q = 0; } else if (x[e] == '"' || x[e] == '\'') q = x[e]; ++e; }
        std::string body = x.substr(i + 1, e - i - 1);
        Tag t;
        if (!body.empty() && body[0] == '/') { t.close = true; t.name = local_name(body.substr(1, body.find_last_not_of(" \t\r\n") - 0)); on(t); i = e + 1; continue; }
        t.open = true;
        if (!body.empty() && body.back() == '/') { t.close = true; body.pop_back(); }
        size_t p = 0;
        while (p < body.size() && !std::isspace(static_cast<unsigned char>(body[p]))) ++p;
        t.name = local_name(body.substr(0, p));
        while (p < body.size()) {
            while (p < body.size() && std::isspace(static_cast<unsigned char>(body[p]))) ++p;
            const size_t eq = body.find('=', p);
            if (eq == std::string::npos) break;
            std::string key = body.substr(p, eq - p);
            key.erase(key.find_last_not_of(" \t\r\n") + 1);
            size_t v = eq + 1;
            while (v < body.size() && std::isspace(static_cast<unsigned char>(body[v]))) ++v;
            if (v >= body.size()) break;
            const char qq = body[v];
            const size_t ve = body.find(qq, v + 1);
            if (ve == std::string::npos) break;
            t.attrs[local_name(key)] = unescape(body.substr(v + 1, ve - v - 1));
            p = ve + 1;
        }
        on(t);
        i = e + 1;
    }
}

int col_index(const std::string& ref) {
    int c = 0;
    for (char ch : ref) {
        if (ch < 'A' || ch > 'Z') { if (ch >= 'a' && ch <= 'z') c = c * 26 + (ch - 'a' + 1); else break; }
        else c = c * 26 + (ch - 'A' + 1);
    }
    return c - 1;
}

std::string number_text(const std::string& v) {
    char* end = nullptr;
    const double d = std::strtod(v.c_str(), &end);
    if (end == v.c_str()) return v;
    if (std::isfinite(d) && d == std::floor(d) && std::fabs(d) < 1e15) { char b[32]; std::snprintf(b, sizeof b, "%lld", static_cast<long long>(d)); return b; }
    char b[40]; std::snprintf(b, sizeof b, "%.15g", d);
    return b;
}

std::string trim(const std::string& s) {
    const auto b = s.find_first_not_of(" \t\r\n\v\f");
    if (b == std::string::npos) return "";
    return s.substr(b, s.find_last_not_of(" \t\r\n\v\f") - b + 1);
}

Table read_xlsx(const std::vector<unsigned char>& data) {
    Zip zip(data);
    std::string sheet_path = "xl/worksheets/sheet1.xml";
    if (zip.has("xl/workbook.xml") && zip.has("xl/_rels/workbook.xml.rels")) {
        std::string rid;
        parse_xml(zip.read("xl/workbook.xml"), [&](const Tag& t) { if (t.open && t.name == "sheet" && rid.empty()) { auto it = t.attrs.find("id"); if (it != t.attrs.end()) rid = it->second; } });
        std::string target;
        parse_xml(zip.read("xl/_rels/workbook.xml.rels"), [&](const Tag& t) {
            if (t.open && t.name == "Relationship" && t.attrs.count("Id") && t.attrs.at("Id") == rid && t.attrs.count("Target")) target = t.attrs.at("Target");
        });
        if (!target.empty()) sheet_path = target[0] == '/' ? target.substr(1) : "xl/" + target;
    }
    if (!zip.has(sheet_path)) throw ServiceError("invalid_file", "Cannot read Excel file: no worksheet found");

    std::vector<std::string> shared;
    if (zip.has("xl/sharedStrings.xml")) {
        bool in_si = false, in_t = false;
        int skip = 0;
        std::string cur;
        parse_xml(zip.read("xl/sharedStrings.xml"), [&](const Tag& t) {
            if (t.is_text) { if (in_si && in_t && !skip) cur += t.text; return; }
            if (t.open && t.name == "si") { in_si = true; cur.clear(); }
            else if (t.open && (t.name == "rPh" || t.name == "phoneticPr")) ++skip;
            else if (t.open && t.name == "t") in_t = true;
            if (t.close) {
                if (t.name == "t") in_t = false;
                else if (t.name == "rPh" || t.name == "phoneticPr") skip = std::max(0, skip - 1);
                else if (t.name == "si") { shared.push_back(cur); in_si = false; }
            }
        });
    }

    Table rows;
    int row_no = 0, col = 0;
    std::string ctype, v, inline_text;
    bool in_cell = false, in_v = false, in_t = false;
    int cur_row = -1;
    auto put = [&](int r, int c, const std::string& val) {
        while (static_cast<int>(rows.size()) <= r) rows.emplace_back();
        auto& row = rows[r];
        if (static_cast<int>(row.size()) <= c) row.resize(c + 1);
        row[c] = val;
    };
    parse_xml(zip.read(sheet_path), [&](const Tag& t) {
        if (t.is_text) { if (in_v) v += t.text; else if (in_t) inline_text += t.text; return; }
        if (t.open && t.name == "row") {
            cur_row = t.attrs.count("r") ? std::atoi(t.attrs.at("r").c_str()) - 1 : row_no;
            row_no = cur_row + 1;
            col = 0;
            while (static_cast<int>(rows.size()) <= cur_row) rows.emplace_back();
        } else if (t.open && t.name == "c") {
            in_cell = true;
            v.clear(); inline_text.clear();
            ctype = t.attrs.count("t") ? t.attrs.at("t") : "n";
            if (t.attrs.count("r")) col = col_index(t.attrs.at("r"));
        } else if (in_cell && t.open && t.name == "v") in_v = true;
        else if (in_cell && t.open && t.name == "t") in_t = true;
        if (t.close) {
            if (t.name == "v") in_v = false;
            else if (t.name == "t") in_t = false;
            else if (t.name == "c" && in_cell) {
                in_cell = false;
                std::string val;
                if (ctype == "s") { const size_t k = static_cast<size_t>(std::atoi(v.c_str())); val = k < shared.size() ? shared[k] : ""; }
                else if (ctype == "inlineStr") val = inline_text;
                else if (ctype == "b") val = v == "1" ? "True" : "False";
                else if (ctype == "str" || ctype == "e") val = v;
                else val = v.empty() ? "" : number_text(v);
                put(std::max(cur_row, 0), col, trim(val));
                ++col;
            }
        }
    });
    return rows;
}

// ------------------------------------------------------------------ csv
bool valid_utf8(const std::string& s) {
    size_t i = 0;
    while (i < s.size()) {
        const unsigned char c = static_cast<unsigned char>(s[i]);
        const int n = c < 0x80 ? 0 : (c >> 5) == 6 ? 1 : (c >> 4) == 14 ? 2 : (c >> 3) == 30 ? 3 : -1;
        if (n < 0) return false;
        for (int k = 1; k <= n; ++k)
            if (i + k >= s.size() || (static_cast<unsigned char>(s[i + k]) >> 6) != 2) return false;
        i += n + 1;
    }
    return true;
}

std::string from_cp1256(const std::string& s) {
    static const char16_t map[128] = {
#include "cp1256.inc"
    };
    std::string out;
    for (unsigned char c : s) append_utf8(out, c < 0x80 ? c : map[c - 0x80]);
    return out;
}

Table read_csv(const std::vector<unsigned char>& data) {
    std::string text(data.begin(), data.end());
    if (text.compare(0, 3, "\xEF\xBB\xBF") == 0) text.erase(0, 3);
    else if (!valid_utf8(text)) text = from_cp1256(text);
    const std::string head = text.substr(0, 4096);
    char delim = ',';
    size_t best = 0;
    for (char d : {',', ';', '\t'}) { const size_t n = std::count(head.begin(), head.end(), d); if (n > best) { best = n; delim = d; } }
    Table rows;
    std::vector<std::string> row;
    std::string field;
    bool quoted = false, any = false;
    auto end_field = [&] { row.push_back(trim(field)); field.clear(); };
    auto end_row = [&] { end_field(); if (any || row.size() > 1 || !row[0].empty()) rows.push_back(row); row.clear(); any = false; };
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (quoted) {
            if (c == '"') { if (i + 1 < text.size() && text[i + 1] == '"') { field += '"'; ++i; } else quoted = false; }
            else field += c;
        } else if (c == '"') { quoted = true; any = true; }
        else if (c == delim) { end_field(); any = true; }
        else if (c == '\n' || c == '\r') { if (c == '\r' && i + 1 < text.size() && text[i + 1] == '\n') ++i; end_row(); }
        else field += c;
    }
    if (!field.empty() || !row.empty()) end_row();
    return rows;
}

std::string lower(std::string s) { for (auto& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c))); return s; }
}  // namespace

Table read_table(const std::vector<unsigned char>& data, const std::string& filename) {
    const std::string n = lower(filename);
    auto ends = [&](const char* e) { const size_t l = std::strlen(e); return n.size() >= l && n.compare(n.size() - l, l, e) == 0; };
    if (ends(".xlsx") || ends(".xlsm")) return read_xlsx(data);
    if (ends(".csv") || ends(".txt")) return read_csv(data);
    throw ServiceError("invalid_file", "Use an Excel (.xlsx) or CSV file");
}

Table read_table_file(const std::string& path) {
    std::ifstream f(std::filesystem::u8path(path), std::ios::binary);
    if (!f) throw ServiceError("invalid_file", "Cannot open file");
    std::vector<unsigned char> bytes((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
    return read_table(bytes, std::filesystem::u8path(path).filename().string());
}

}  // namespace uniomr
