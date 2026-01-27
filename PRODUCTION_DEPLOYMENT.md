# AI Validator Production Deployment Guide

## 🚀 Overview

This guide provides comprehensive instructions for deploying the AI Validator system to production. The system consists of multiple components that work together to provide reliable code validation services.

## 📋 Prerequisites

### Infrastructure Requirements
- **Kubernetes Cluster**: v1.24+ with at least 3 nodes
- **Container Registry**: Docker Hub or private registry
- **Domain Names**: API and dashboard subdomains
- **SSL Certificates**: Via cert-manager or manual
- **Monitoring Stack**: Prometheus + Grafana
- **Log Aggregation**: ELK stack or similar

### Resource Requirements
- **API Service**: 3 replicas, 256-512MB RAM each
- **Worker Service**: 5-20 replicas, 512MB-1GB RAM each
- **Dashboard**: 2 replicas, 128-256MB RAM each
- **Redis**: 1 instance, 512MB RAM minimum
- **MongoDB**: 3 replicas, 1GB RAM each

## 🔧 Configuration

### 1. Environment Variables

Create `.env.production` file:

```env
# API Configuration
NODE_ENV=production
PORT=3000
API_URL=https://api.aivalidator.io

# Database
MONGODB_URI=mongodb://mongodb-0.mongodb-service:27017,mongodb-1.mongodb-service:27017,mongodb-2.mongodb-service:27017/aivalidator?replicaSet=rs0
REDIS_HOST=redis-service
REDIS_PORT=6379

# Authentication
JWT_SECRET=<generate-secure-secret>
JWT_EXPIRY=7d

# AI Providers
OPENAI_API_KEY=<your-openai-key>
ANTHROPIC_API_KEY=<your-anthropic-key>

# Billing
STRIPE_SECRET_KEY=<your-stripe-secret>
STRIPE_WEBHOOK_SECRET=<your-webhook-secret>

# Monitoring
SENTRY_DSN=<your-sentry-dsn>
NEW_RELIC_LICENSE_KEY=<your-newrelic-key>

# Email
SMTP_HOST=smtp.sendgrid.net
SMTP_PORT=587
SMTP_USER=<your-smtp-user>
SMTP_PASS=<your-smtp-pass>
```

### 2. Kubernetes Secrets

```bash
# Create namespace
kubectl create namespace ai-validator

# Create secrets
kubectl create secret generic db-secrets \
  --from-literal=mongodb-uri=$MONGODB_URI \
  --from-literal=mongo-username=$MONGO_USERNAME \
  --from-literal=mongo-password=$MONGO_PASSWORD \
  -n ai-validator

kubectl create secret generic app-secrets \
  --from-literal=jwt-secret=$JWT_SECRET \
  --from-literal=stripe-key=$STRIPE_SECRET_KEY \
  --from-literal=openai-key=$OPENAI_API_KEY \
  --from-literal=anthropic-key=$ANTHROPIC_API_KEY \
  -n ai-validator
```

## 📦 Build & Deploy

### 1. Build Docker Images

```bash
# Build all services
docker build -f Dockerfile.production --target api -t aivalidator/api:latest .
docker build -f Dockerfile.production --target worker -t aivalidator/worker:latest .
docker build -f Dockerfile.production --target dashboard -t aivalidator/dashboard:latest .

# Push to registry
docker push aivalidator/api:latest
docker push aivalidator/worker:latest
docker push aivalidator/dashboard:latest
```

### 2. Deploy to Kubernetes

```bash
# Apply configurations
kubectl apply -f k8s/production/deployment.yaml
kubectl apply -f k8s/production/services.yaml
kubectl apply -f k8s/production/ingress.yaml
kubectl apply -f k8s/production/hpa.yaml

# Verify deployment
kubectl get pods -n ai-validator
kubectl get services -n ai-validator
kubectl get ingress -n ai-validator
```

### 3. Database Setup

```bash
# Initialize MongoDB replica set
kubectl exec -it mongodb-0 -n ai-validator -- mongosh

> rs.initiate({
    _id: "rs0",
    members: [
      { _id: 0, host: "mongodb-0.mongodb-service:27017" },
      { _id: 1, host: "mongodb-1.mongodb-service:27017" },
      { _id: 2, host: "mongodb-2.mongodb-service:27017" }
    ]
  })

> rs.status()

# Create application user
> use aivalidator
> db.createUser({
    user: "appuser",
    pwd: "<secure-password>",
    roles: [{ role: "readWrite", db: "aivalidator" }]
  })
```

### 4. SSL/TLS Setup

```yaml
# Install cert-manager
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.12.0/cert-manager.yaml

# Create ClusterIssuer
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-prod
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: admin@aivalidator.io
    privateKeySecretRef:
      name: letsencrypt-prod
    solvers:
    - http01:
        ingress:
          class: nginx
```

## 📊 Monitoring Setup

### 1. Deploy Prometheus

```bash
# Add Prometheus Helm repo
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update

# Install Prometheus
helm install prometheus prometheus-community/prometheus \
  --namespace monitoring \
  --create-namespace \
  --values monitoring/prometheus-values.yaml
```

### 2. Deploy Grafana

```bash
# Install Grafana
helm install grafana grafana/grafana \
  --namespace monitoring \
  --values monitoring/grafana-values.yaml

# Get admin password
kubectl get secret --namespace monitoring grafana -o jsonpath="{.data.admin-password}" | base64 --decode
```

### 3. Import Dashboards

Import the following dashboards in Grafana:
- `monitoring/dashboards/api-metrics.json`
- `monitoring/dashboards/worker-metrics.json`
- `monitoring/dashboards/system-metrics.json`
- `monitoring/dashboards/business-metrics.json`

## 🔐 Security Hardening

### 1. Network Policies

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: api-network-policy
  namespace: ai-validator
spec:
  podSelector:
    matchLabels:
      app: api
  policyTypes:
  - Ingress
  - Egress
  ingress:
  - from:
    - namespaceSelector:
        matchLabels:
          name: ingress-nginx
    ports:
    - protocol: TCP
      port: 3000
  egress:
  - to:
    - podSelector:
        matchLabels:
          app: redis
    - podSelector:
        matchLabels:
          app: mongodb
```

### 2. Pod Security Policies

```yaml
apiVersion: policy/v1beta1
kind: PodSecurityPolicy
metadata:
  name: restricted
spec:
  privileged: false
  allowPrivilegeEscalation: false
  requiredDropCapabilities:
    - ALL
  volumes:
    - 'configMap'
    - 'emptyDir'
    - 'projected'
    - 'secret'
    - 'persistentVolumeClaim'
  runAsUser:
    rule: 'MustRunAsNonRoot'
  seLinux:
    rule: 'RunAsAny'
  fsGroup:
    rule: 'RunAsAny'
  readOnlyRootFilesystem: true
```

### 3. RBAC Configuration

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  namespace: ai-validator
  name: app-role
rules:
- apiGroups: [""]
  resources: ["configmaps", "secrets"]
  verbs: ["get", "list"]
- apiGroups: [""]
  resources: ["pods"]
  verbs: ["get", "list", "watch"]
```

## 🔄 Backup & Recovery

### 1. MongoDB Backup

```bash
# Create backup CronJob
apiVersion: batch/v1
kind: CronJob
metadata:
  name: mongodb-backup
  namespace: ai-validator
spec:
  schedule: "0 2 * * *"  # Daily at 2 AM
  jobTemplate:
    spec:
      template:
        spec:
          containers:
          - name: mongodb-backup
            image: mongo:6.0
            command:
            - sh
            - -c
            - |
              mongodump --uri=$MONGODB_URI --out=/backup/$(date +%Y%m%d)
              # Upload to S3
              aws s3 cp /backup/$(date +%Y%m%d) s3://ai-validator-backups/ --recursive
```

### 2. Redis Backup

```bash
# Redis backup script
kubectl exec redis-0 -n ai-validator -- redis-cli BGSAVE
kubectl cp ai-validator/redis-0:/data/dump.rdb ./redis-backup-$(date +%Y%m%d).rdb
```

## 📈 Scaling Strategy

### 1. Horizontal Pod Autoscaling

```yaml
# Already configured in deployment.yaml
# Adjust thresholds as needed:
metrics:
- type: Resource
  resource:
    name: cpu
    target:
      type: Utilization
      averageUtilization: 70
- type: Resource
  resource:
    name: memory
    target:
      type: Utilization
      averageUtilization: 80
```

### 2. Vertical Pod Autoscaling

```bash
# Install VPA
kubectl apply -f https://github.com/kubernetes/autoscaler/releases/latest/download/vertical-pod-autoscaler.yaml

# Create VPA for API
apiVersion: autoscaling.k8s.io/v1
kind: VerticalPodAutoscaler
metadata:
  name: api-vpa
  namespace: ai-validator
spec:
  targetRef:
    apiVersion: "apps/v1"
    kind: Deployment
    name: api
  updatePolicy:
    updateMode: "Auto"
```

## 🚨 Incident Response

### 1. Health Checks

```bash
# Check service health
curl https://api.aivalidator.io/health
curl https://api.aivalidator.io/ready

# Check pod status
kubectl get pods -n ai-validator
kubectl describe pod <pod-name> -n ai-validator

# Check logs
kubectl logs -f deployment/api -n ai-validator
kubectl logs -f deployment/worker -n ai-validator
```

### 2. Common Issues

#### High Latency
```bash
# Check queue backlog
kubectl exec -it redis-0 -n ai-validator -- redis-cli
> LLEN validation:queue

# Scale workers
kubectl scale deployment worker --replicas=10 -n ai-validator
```

#### Database Connection Issues
```bash
# Check MongoDB status
kubectl exec -it mongodb-0 -n ai-validator -- mongosh --eval "rs.status()"

# Check connection pool
kubectl logs deployment/api -n ai-validator | grep "connection"
```

#### Memory Issues
```bash
# Check memory usage
kubectl top pods -n ai-validator

# Increase memory limits
kubectl set resources deployment/api --limits=memory=1Gi -n ai-validator
```

## 📝 Maintenance

### 1. Rolling Updates

```bash
# Update image
kubectl set image deployment/api api=aivalidator/api:v2.0.0 -n ai-validator

# Check rollout status
kubectl rollout status deployment/api -n ai-validator

# Rollback if needed
kubectl rollout undo deployment/api -n ai-validator
```

### 2. Database Maintenance

```bash
# Compact MongoDB
kubectl exec -it mongodb-0 -n ai-validator -- mongosh
> db.runCommand({ compact: 'validations' })

# Redis memory optimization
kubectl exec -it redis-0 -n ai-validator -- redis-cli
> MEMORY DOCTOR
> CONFIG SET maxmemory-policy allkeys-lru
```

## 📊 Performance Tuning

### 1. API Optimization
- Enable HTTP/2 in Ingress
- Configure connection pooling
- Implement response caching
- Use CDN for static assets

### 2. Database Optimization
- Create appropriate indexes
- Configure read preferences
- Implement connection pooling
- Regular index optimization

### 3. Cache Optimization
- Tune Redis memory settings
- Implement cache warming
- Configure TTL appropriately
- Monitor cache hit rates

## 🔗 Useful Commands

```bash
# Get all resources
kubectl get all -n ai-validator

# Port forwarding for debugging
kubectl port-forward service/api-service 3000:3000 -n ai-validator

# Execute commands in pods
kubectl exec -it deployment/api -n ai-validator -- /bin/sh

# View recent events
kubectl get events -n ai-validator --sort-by='.lastTimestamp'

# Describe resources
kubectl describe deployment api -n ai-validator
kubectl describe service api-service -n ai-validator
kubectl describe ingress ai-validator-ingress -n ai-validator

# Check resource usage
kubectl top nodes
kubectl top pods -n ai-validator

# View logs
kubectl logs -f deployment/api -n ai-validator --tail=100
kubectl logs -f deployment/worker -n ai-validator --tail=100

# Scale deployments
kubectl scale deployment api --replicas=5 -n ai-validator
kubectl scale deployment worker --replicas=10 -n ai-validator
```

## 📚 Documentation

- [API Documentation](https://api.aivalidator.io/docs)
- [Dashboard Guide](https://dashboard.aivalidator.io/help)
- [Plugin Development](./docs/plugin-development.md)
- [Troubleshooting Guide](./docs/troubleshooting.md)

## 🆘 Support

- **Email**: support@aivalidator.io
- **Slack**: [AI Validator Community](https://aivalidator.slack.com)
- **GitHub Issues**: [github.com/aivalidator/issues](https://github.com/aivalidator/issues)

---

Last Updated: 2024-01-20
Version: 1.0.0
