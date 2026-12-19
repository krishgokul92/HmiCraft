/**
 * XXH64 with seed 0, the hash of the package (12 § 12.2). It finds damage, it does not protect
 * against somebody who changes a file on purpose.
 *
 * Our own code, written from the description of the algorithm, "xxHash fast digest algorithm" by
 * Yann Collet (https://github.com/Cyan4973/xxHash/blob/dev/doc/xxhash_spec.md), which may be
 * used freely.
 */
#pragma once

#include <cstddef>
#include <cstdint>

namespace artz {

/** `bytes` may be null when `size` is 0. */
uint64_t hash64(const void* bytes, size_t size);

}  // namespace artz
