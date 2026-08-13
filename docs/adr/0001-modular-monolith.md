# ADR 0001: Modular monolith

Status: accepted

pino-core is one deployable Worker and one D1 database per environment. Future business capabilities are modules within that deployable, with explicit interfaces and enforced dependency boundaries. Microservices and business-specific databases are out of scope.

