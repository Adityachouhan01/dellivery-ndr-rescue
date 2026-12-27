# Performance and reliability

## Local optimized benchmark

Generated data on a local MongoDB replica, Windows, Node 24. The workload used 2,000 records over 40 pages. No external API latency is included.

| Operation | Samples | Median | p95 |
|---|---:|---:|---:|
| Exact shipment lookup | 50 | 1 ms | 2 ms |
| Dashboard aggregation | 8 | 784 ms | 914 ms |
| Shipment pagination | 10 | 15 ms | 27 ms |

Ingestion took 16.675 s. The lookup examined one indexed key and one document. The dashboard has a small sample and a higher cost than indexed reads. These observations are not production latency guarantees.

## Hosted observations

A cold probe encountered HTTP 502 before health recovered in 23.47 s. Database readiness then returned 200 in 305 ms. An earlier warm measurement saw landing HTML in 213 ms and proxied readiness in 465 ms. A fresh phone-sized browser loaded orders in 9.63 seconds after an idle interval with one session POST. The previous session was denied with 401 after 30 minutes. A separate service restart preserved the selected order, human ownership and STOP.

A user can experience delays from network conditions and instance sleep. Earlier browser checks had two 90-second waits with no confirmed cause. Subsequent runs completed. The frontend uses bounded readiness probes and a visible retry action. A normal hosted request allows 45 seconds, with 75 seconds for start and chat messages. Transient bodyless GET failures can retry once, subject to cancellation and server retry advice. Writes never replay automatically.
