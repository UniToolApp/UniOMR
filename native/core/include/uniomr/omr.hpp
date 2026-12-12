// UniOMR native reading core: finds the registration markers of a scanned
// sheet, aligns it, and reads the bubbles. No GUI, no web, no Python.
// A port of engine/uniomr/omr/reader.py (UniOMR's own-sheet path); the Python
// engine stays the reference and tests compare the two.
#pragma once

#include <nlohmann/json.hpp>
#include <opencv2/core.hpp>

#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace uniomr {

constexpr double kPxPerMm = 8.0;

struct ReadParams {
    double filled_threshold = 0.42;
    double empty_threshold = 0.18;
    int pixel_dark_level = 150;
    double dominance_margin = 0.30;
    double review_confidence = 0.60;
    double max_alignment_error_mm = 1.5;
    std::string unclear_policy = "wrong";
    static ReadParams from_json(const nlohmann::json& j);
    nlohmann::json to_json() const;
};

struct Option { int index = 0; std::string value; double cx = 0, cy = 0, r = 0; };
struct AnswerBlock { int question = 0; std::string block; std::vector<Option> options; };
struct IdColumn { int position = 0; std::vector<Option> options; };
struct IdField { std::string kind, block; std::vector<IdColumn> columns; };
struct VersionField { std::string block; std::vector<Option> options; };
struct FiducialMarker { std::string id; double cx = 0, cy = 0; };

struct Layout {
    std::string layout_id;
    double page_w = 210, page_h = 297, fiducial_size = 7, inner_radius_ratio = 0.7;
    bool has_qr = false;
    std::vector<FiducialMarker> markers;  // TL, TR, BR, BL
    std::vector<AnswerBlock> answers;
    std::vector<IdField> id_fields;
    std::optional<VersionField> version_field;
    static Layout from_json(const nlohmann::json& j);
};

class SheetReadError : public std::runtime_error {
public:
    SheetReadError(std::string code, const std::string& message) : std::runtime_error(message), code_(std::move(code)) {}
    const std::string& code() const { return code_; }
private:
    std::string code_;
};

struct AnswerResult {
    int question = 0;
    std::string detected;
    std::optional<std::string> candidate;
    std::vector<int> indices;
    std::string flag;  // ok | blank | multiple | ambiguous
    double confidence = 0;
    std::vector<double> ratios;
    bool needs_review = false;
    std::string note;
};

struct IdResult {
    std::string kind, value;
    bool complete = false;
    std::vector<std::string> flags;
    double confidence = 0;
};

struct VersionResult { std::string value, flag; double confidence = 0; };

struct SheetResult {
    std::string layout_id;
    int rotation = 0;
    double alignment_error_mm = 0, skew_residual_mm = 0;
    std::vector<AnswerResult> answers;
    std::vector<IdResult> ids;
    std::optional<VersionResult> version;
    std::vector<std::string> warnings;
    bool needs_review = false;
    nlohmann::json to_json() const;
};

/// Decode PNG / JPEG / TIFF / BMP bytes to 8-bit grayscale. Throws SheetReadError("bad_image").
cv::Mat load_gray(const std::vector<unsigned char>& bytes, int page_index = 0);

/// Read one page. Throws SheetReadError when the markers cannot be found.
SheetResult read_sheet(const cv::Mat& gray, const Layout& layout, const ReadParams& params = {});

}  // namespace uniomr
