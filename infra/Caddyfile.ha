# Tredeva Puja - Caddy edge config for TWO api upstreams (Phase 12a). Same as Caddyfile except the api site block.
# Select with CADDYFILE=./Caddyfile.ha in .env (docker-compose.ha.yml mounts it). UNVERIFIED: not validated with `caddy validate`.
#
# Why these choices:
#  - Socket.IO's HTTP long-polling transport needs every request of a session on the same instance. Clients try websocket
#    first and fall back to polling, so we use cookie affinity: a polling session sticks, a websocket needs nothing.
#  - Active health checks on /health/ready: an instance that is draining (SIGTERM) or lost its DB/Redis leaves rotation.
#  - lb_try_duration lets one request retry the other instance when the first is mid-restart.
# For the 2-VM layout, replace `api:4000 api2:4000` with `api:4000 <vm2-private-ip>:4000`, or let Cloudflare Load Balancing
# do the balancing across VMs and keep a single upstream here (docs/runbooks/cloudflare-load-balancing.md).

{
	auto_https disable_certs

	servers {
		import /etc/caddy/dynamic/cloudflare-ips.conf
		client_ip_headers CF-Connecting-IP X-Forwarded-For
	}
}

(origin_tls) {
	tls /etc/caddy/certs/origin.pem /etc/caddy/certs/origin.key
}

(security_headers) {
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "SAMEORIGIN"
		Referrer-Policy "strict-origin-when-cross-origin"
		Permissions-Policy "camera=(self), microphone=(self), geolocation=(self), payment=(self)"
		Cross-Origin-Opener-Policy "same-origin-allow-popups"
		-Server
		-X-Powered-By
	}
}

(block_internal_paths) {
	@internal_only path /metrics /metrics/*
	handle @internal_only {
		respond "Not Found" 404
	}
}

(proxy_headers) {
	header_up X-Real-IP {client_ip}
	header_up X-Forwarded-For {client_ip}
	header_up X-Forwarded-Proto https
}

{$WEB_HOST} {
	import origin_tls
	import security_headers
	import block_internal_paths
	encode zstd gzip

	log {
		output stdout
		format json
	}

	handle {
		reverse_proxy web:3000 {
			import proxy_headers
		}
	}
}

{$API_HOST} {
	import origin_tls
	import security_headers
	import block_internal_paths
	encode zstd gzip

	log {
		output stdout
		format json
	}

	# When the realtime split is on (docs/runbooks/socket-split.md), uncomment this and add a `realtime` service:
	# @sockets path /socket.io /socket.io/*
	# handle @sockets {
	# 	reverse_proxy realtime:4000 {
	# 		lb_policy cookie tredeva_rt
	# 		import proxy_headers
	# 	}
	# }

	handle {
		reverse_proxy api:4000 api2:4000 {
			lb_policy cookie tredeva_api
			lb_try_duration 5s
			lb_try_interval 250ms

			health_uri /health/ready
			health_interval 5s
			health_timeout 2s
			health_status 2xx
			fail_duration 10s

			import proxy_headers
		}
	}
}

:443 {
	import origin_tls
	respond "Not Found" 404
}
