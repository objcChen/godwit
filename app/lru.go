package app

// Cache caps for GPU-backed decoded image maps on the UI thread.
const (
	maxAvatarCache  = 160
	maxPaletteCards = 64
	maxTypeIcons    = 64
)

// lruTouch moves k to the most-recently-used end of order.
func lruTouch[K comparable](order *[]K, k K) {
	s := *order
	for i, existing := range s {
		if existing == k {
			if i == len(s)-1 {
				return
			}
			copy(s[i:], s[i+1:])
			s[len(s)-1] = k
			return
		}
	}
	*order = append(s, k)
}

// lruPut inserts or updates k in m and evicts the least-recently-used entries
// beyond limit so GPU texture / IOSurface retention stays bounded.
func lruPut[K comparable, V any](m map[K]V, order *[]K, limit int, k K, v V) {
	if _, ok := m[k]; ok {
		m[k] = v
		lruTouch(order, k)
		return
	}
	m[k] = v
	*order = append(*order, k)
	for len(m) > limit && len(*order) > 0 {
		oldest := (*order)[0]
		*order = (*order)[1:]
		delete(m, oldest)
	}
	if len(*order) == 0 {
		*order = nil
	} else if cap(*order) > limit*4 && len(*order) <= limit {
		// Compact backing array after many evictions so old keys don't linger.
		compacted := make([]K, len(*order))
		copy(compacted, *order)
		*order = compacted
	}
}
