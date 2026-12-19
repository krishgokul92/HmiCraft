/**
 * SVG path data (02 § 2.6.7, `packages/schema/src/path-data.ts`, `path-size.ts`) and motion guides
 * (P1, 05 § 5.4.6, `packages/runtime-core/src/guide.ts`): the outline a `path`, `arc`, `ellipse`
 * or `rect` gives the nodes that follow it, as straight pieces with their direction.
 */
#pragma once
#include <functional>
#include <string>
#include <vector>

#include "artz/value.h"

namespace artz::logic {

struct PathCommand {
  /** 'M', 'L', 'C', 'Q' or 'Z'. */
  char op = 'M';
  double x1 = 0, y1 = 0, x2 = 0, y2 = 0, x = 0, y = 0;
};

/** Parses path data; on an error, the commands before it. */
std::vector<PathCommand> parsePathData(const std::string& d);
/** The bounds of path commands; false when there is no point. */
bool pathBounds(const std::vector<PathCommand>& commands, double out[4]);
/** A valid `viewBox` (positive size), or false. */
bool viewBoxOf(const Value& value, double out[4]);
/** The natural size of a path node: its viewBox size, else the bounds of its data. */
void pathNaturalSize(const Value& d, const Value& viewBox, double* w, double* h);

struct GuidePiece {
  double x0, y0, x1, y1, length, at, a0, a1;
};

struct GuideLine {
  std::vector<GuidePiece> pieces;
  double length = 0;
  bool closed = false;
};

struct GuidePoint {
  double x, y, angle;
};

/** The outline of a node of a guide type in its box, or false. */
bool guideLine(const std::string& type, double width, double height,
               const std::function<Value(const char*)>& prop, GuideLine* out);
GuidePoint guidePoint(const GuideLine& line, double progress);
bool isGuideType(const std::string& type);

}  // namespace artz::logic
