package metrics

import "runtime"

// RegisterRuntime добавляет показатели насыщения процесса Go: число горутин и
// размер выделенной кучи. Значения читаются при каждом снятии метрик.
func RegisterRuntime(r *Registry) {
	r.GaugeFunc("molotalk_go_goroutines", "Number of goroutines.", func() float64 {
		return float64(runtime.NumGoroutine())
	})
	r.GaugeFunc("molotalk_go_heap_alloc_bytes", "Bytes of allocated heap objects.", func() float64 {
		var stats runtime.MemStats
		runtime.ReadMemStats(&stats)
		return float64(stats.HeapAlloc)
	})
}
