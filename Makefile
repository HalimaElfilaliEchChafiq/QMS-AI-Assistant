# Shortcuts for macOS and Linux (Windows: scripts/*.ps1).
.PHONY: up up-gpu down reset setup dev test e2e

up:        ## Whole stack in Docker, CPU only
	docker compose up --build
up-gpu:    ## Whole stack in Docker on an NVIDIA GPU, with the reranker
	docker compose -f docker-compose.yml -f docker-compose.gpu.yml up --build
down:
	docker compose down
reset:     ## Remove the stack and its data volumes
	docker compose down -v
setup:     ## Native development setup
	scripts/setup.sh
dev:
	scripts/dev.sh
test:
	scripts/test.sh
e2e:
	pnpm test:e2e
