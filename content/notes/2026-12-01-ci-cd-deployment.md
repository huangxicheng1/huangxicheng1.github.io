---
title: CI/CD 部署：从零讲明白
date: 2026-12-01
type: note
category: 云部署
summary: 用一条自动化流水线替代「手动打包、手动上传、手动重启」：CI 与 CD 各解决什么问题、一条 Spring Boot + Docker 的完整流水线、四段 GitLab CI 配置逐行解释、工具地图，以及最容易混淆的几个点。
tags: CI/CD, 部署, Docker, DevOps
---
> **CI/CD 就是用一条自动化流水线，替代“人手动打包、手动上传、手动重启”的部署方式。**

---

## 一、先看没有 CI/CD 的日子

假设你写了一个 Spring Boot 项目，要上线给用户用。传统流程是这样的：

1. 本地 `mvn package` 打出 jar 包
2. 用 Xftp/WinSCP 把 jar 传到服务器
3. SSH 登录服务器，`ps -ef | grep java` 找到旧进程，`kill -9`
4. `nohup java -jar app.jar &` 启动新的
5. 盯着日志看有没有报错
6. 出问题？把旧的 jar 翻出来，再手动来一遍

这套流程的问题：

- 慢，一次发布半小时起步
- 容易出错：忘了改配置、传错文件、kill 错进程
- 只能“半夜上线”，因为要停服务
- 没人能保证服务器上的环境和开发机一致，于是出现“我本地能跑啊”
- 出了问题回滚全靠记忆和手速

**CI/CD 就是把这 6 步全部变成代码，让机器自动跑。**

---

## 二、CI：持续集成，解决“合并代码”的问题

CI = Continuous Integration，持续集成。

核心思想只有一句：**每次有人 push 代码，机器就自动把它编译一遍、测试一遍、打包一遍，几分钟内告诉你结果。**

它干的具体活：

| 步骤 | 干什么 | 对应 Java 项目里的命令 |
|---|---|---|
| 拉代码 | 把最新代码下载到构建机 | `git clone` / `git pull` |
| 编译 | 确认代码能编过 | `mvn compile` |
| 单元测试 | 确认逻辑没坏 | `mvn test` |
| 代码扫描 | 查坏味道、漏洞、覆盖率 | SonarQube |
| 构建产物 | 打出可部署的包 | `mvn package` → jar / `docker build` → 镜像 |

它的价值在于“快”和“早”：你提交后 5 分钟就知道自己有没有把主干搞挂，而不是等到周五上线才发现。**主干代码随时处于“可发布”状态，这是 CI 的终极目标。**

---

## 三、CD：持续交付 / 持续部署，解决“发布上线”的问题

CD 有两个意思，很多人分不清：

- **持续交付（Continuous Delivery）**：自动构建、自动测试、自动部署到测试环境和预发环境，但**最后一步“上生产”要人点一下审批**
- **持续部署（Continuous Deployment）**：连审批都不要，代码一合并，自动一路跑到生产环境

两者流水线前面 95% 一模一样，区别只在最后一步有没有人工卡点。大多数公司用的是持续交付，因为生产环境直接全自动风险太高。

---

## 四、一条完整的流水线长什么样

以 Spring Boot + Docker 项目为例，`git push` 之后自动触发：

```
开发者 git push
      │
      ▼
┌──────────────── CI 阶段（保证代码质量）────────────────┐
│  1. 拉取代码                                            │
│  2. mvn clean package（编译 + 单测，失败直接终止）        │
│  3. SonarQube 代码扫描（漏洞、坏味道、覆盖率）             │
│  4. docker build 打镜像，打上版本号 app:v1.2.3            │
│  5. docker push 推到镜像仓库（Harbor / 阿里云 ACR）        │
└──────────────────────────────────────────────────────┘
      │
      ▼
┌──────────────── CD 阶段（发布到环境）────────────────────┐
│  6. 自动部署到【测试环境】，跑接口/冒烟测试                 │
│  7. 自动部署到【预发环境】，QA 验收                        │
│  8. ★ 人工审批（持续交付有这一步，持续部署没有）★           │
│  9. 滚动更新【生产环境】，旧容器逐个替换成新容器              │
│ 10. 健康检查通过 → 发布完成；失败 → 自动回滚               │
└──────────────────────────────────────────────────────┘
      │
      ▼
  钉钉/飞书机器人通知：发布成功 ✅ 或失败 ❌
```

几个关键认知：

- **CI 的产物是“镜像”，不是 jar。** 有了 Docker，流水线打包的是镜像，镜像里自带 JDK、依赖、配置，所以在哪里跑都一致，“我本地能跑”这个问题就从根上消失了
- **每一步失败，流水线立刻停，后面的不跑。** 编译不过就不会打镜像，测试不过就不会上生产
- **回滚就是把镜像版本号切回去。** 因为每次发布都是新镜像 tag，回滚就是 `app:v1.2.2` 换回 `app:v1.2.1`，几秒钟搞定，不用重新编译

---

## 五、看一份真实的配置文件，你就彻底懂了

GitLab CI 用一个 `.gitlab-ci.yml` 放在仓库根目录，GitLab 检测到这个文件就会自动跑。下面是最小可用版本，逐段解释：

```yaml
stages:            # 定义流水线有哪几个阶段，按顺序执行
  - build
  - test
  - docker
  - deploy

variables:         # 全局变量
  IMAGE: registry.example.com/myapp   # 镜像仓库地址
  TAG: $CI_COMMIT_SHORT_SHA           # 用 git 短 hash 当版本号，保证唯一

build-job:        # 第一个任务：编译
  stage: build
  image: maven:3.9-eclipse-temurin-17   # 用官方 maven 镜像当构建环境
  script:
    - mvn clean compile
  cache:
    paths:
      - .m2/repository     # 缓存 Maven 依赖，不然每次都重新下载

test-job:         # 第二个任务：跑单测
  stage: test
  image: maven:3.9-eclipse-temurin-17
  script:
    - mvn test

docker-job:       # 第三个任务：打镜像并推仓库
  stage: docker
  image: docker:24
  script:
    - docker build -t $IMAGE:$TAG .
    - docker push $IMAGE:$TAG
  only:
    - main        # 只有 main 分支的提交才打镜像

deploy-job:       # 第四个任务：部署到生产
  stage: deploy
  image: bitnami/kubectl:latest
  script:
    - kubectl set image deployment/myapp myapp=$IMAGE:$TAG
  environment: production
  when: manual    # ← 这一行就是“持续交付”的人工审批卡点
  only:
    - main
```

看懂这个文件就掌握了 CI/CD 的本质：**流水线 = 把你手动敲的命令，按顺序写进一个文件，再加触发条件和卡点。** Jenkins、GitHub Actions 换汤不换药，都是这个逻辑。

---

## 六、工具地图：各环节用什么

| 环节 | 主流工具 | 说明 |
|---|---|---|
| 代码托管 + 流水线 | GitLab CI/CD、GitHub Actions | 配置文件在仓库里，最省事 |
| 自建流水线 | Jenkins | 老牌，插件多，需要自己维护机器 |
| 国内一站式 | 阿里云云效、腾讯 CODING、Gitee Go | 对国内网络友好 |
| 容器化 | Docker | 把环境和代码打成镜像 |
| 镜像仓库 | Harbor（自建）、阿里云 ACR、Docker Hub | 存放镜像的地方 |
| 编排/部署 | Kubernetes、Docker Compose | K8s 负责滚动更新、健康检查、自动扩缩 |
| 代码质量 | SonarQube | 扫 bug、漏洞、重复率 |
| GitOps 进阶 | ArgoCD | 声明式部署，集群状态和 Git 自动同步 |

小白阶段先掌握 **Git + Docker + 一个 CI 工具 + 一台服务器** 这条线就够用，K8s、ArgoCD 是后面的事。

---

## 七、几个最容易混的点

- CI/CD ≠ DevOps。DevOps 是一套“开发运维一体化”的文化和实践，CI/CD 只是其中最核心的一条流水线实践
- Docker 和 CI/CD 不是替代关系。Docker 解决“环境一致”，CI/CD 解决“流程自动”，两者是搭档
- 持续交付和持续部署区别只在最后一步有没有人审批，不是两套不同的工具
- 有 CI/CD 不代表没有 bug。它保证的是“每次改动都经过完整验证流程”，而不是“代码一定正确”
