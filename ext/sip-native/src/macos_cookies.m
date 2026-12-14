/**
 * [INPUT]: macOS WebKit (WKWebsiteDataStore / WKHTTPCookieStore / WKWebsiteDataRecord) and Foundation (NSHTTPCookie / NSJSONSerialization)
 * [OUTPUT]: C ABI helpers sip_read_wk_cookies_json, sip_clear_wk_cookies, and sip_free_cstr for ext/sip-native
 * [POS]: Native macOS Objective-C bridge reading HttpOnly cookies and clearing cookies/localStorage/sessionStorage from Sip's embedded WKWebView login dialogs
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>
#include <stdlib.h>
#include <string.h>

static BOOL sip_domain_matches_list(NSString *domain, NSArray<NSString *> *targets) {
    if (!domain || domain.length == 0) return NO;
    NSString *d = [[domain lowercaseString] stringByTrimmingCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"."]];
    for (NSString *raw in targets) {
        NSString *t = [[raw lowercaseString] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (t.length == 0) continue;
        if ([d isEqualToString:t] || [d hasSuffix:[@"." stringByAppendingString:t]]) {
            return YES;
        }
    }
    return NO;
}

char *sip_read_wk_cookies_json(void) {
    // Must not block main thread waiting on a main-queue async callback
    if ([NSThread isMainThread]) {
        return strdup("[]");
    }

    __block char *result = NULL;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);

    dispatch_async(dispatch_get_main_queue(), ^{
        @autoreleasepool {
            WKWebsiteDataStore *store = [WKWebsiteDataStore defaultDataStore];
            WKHTTPCookieStore *cookieStore = store.httpCookieStore;
            [cookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
                @autoreleasepool {
                    NSMutableArray *arr = [NSMutableArray arrayWithCapacity:cookies.count];
                    for (NSHTTPCookie *c in cookies) {
                        if (!c.name || !c.value || !c.domain) continue;
                        [arr addObject:@{
                            @"name": c.name,
                            @"value": c.value,
                            @"domain": c.domain,
                            @"httpOnly": @(c.isHTTPOnly),
                            @"secure": @(c.isSecure),
                        }];
                    }
                    NSError *err = nil;
                    NSData *data = [NSJSONSerialization dataWithJSONObject:arr options:0 error:&err];
                    if (data && !err) {
                        NSString *str = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
                        if (str) {
                            result = strdup([str UTF8String]);
                        }
                    }
                    dispatch_semaphore_signal(sem);
                }
            }];
        }
    });

    dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC));
    dispatch_semaphore_wait(sem, timeout);
    return result ? result : strdup("[]");
}

int sip_clear_wk_cookies(const char *domains_csv) {
    if (!domains_csv || domains_csv[0] == '\0' || [NSThread isMainThread]) {
        return 0;
    }

    NSString *csv = [NSString stringWithUTF8String:domains_csv];
    NSArray<NSString *> *targets = [csv componentsSeparatedByString:@","];
    __block int cookieDeleted = 0;
    __block int storageDeleted = 0;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);

    dispatch_async(dispatch_get_main_queue(), ^{
        @autoreleasepool {
            WKWebsiteDataStore *store = [WKWebsiteDataStore defaultDataStore];
            WKHTTPCookieStore *cookieStore = store.httpCookieStore;
            dispatch_group_t grp = dispatch_group_create();

            // 1. Clear matching HTTP cookies
            dispatch_group_enter(grp);
            [cookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
                @autoreleasepool {
                    NSMutableArray<NSHTTPCookie *> *toDelete = [NSMutableArray array];
                    for (NSHTTPCookie *c in cookies) {
                        if (sip_domain_matches_list(c.domain, targets)) {
                            [toDelete addObject:c];
                        }
                    }
                    for (NSHTTPCookie *c in toDelete) {
                        dispatch_group_enter(grp);
                        [cookieStore deleteCookie:c completionHandler:^{
                            cookieDeleted += 1;
                            dispatch_group_leave(grp);
                        }];
                    }
                    dispatch_group_leave(grp);
                }
            }];

            // 2. Clear matching localStorage & sessionStorage (e.g. Jike JK_ACCESS_TOKEN)
            NSSet<NSString *> *storageTypes = [NSSet setWithObjects:
                WKWebsiteDataTypeLocalStorage,
                WKWebsiteDataTypeSessionStorage,
                nil];
            dispatch_group_enter(grp);
            [store fetchDataRecordsOfTypes:storageTypes completionHandler:^(NSArray<WKWebsiteDataRecord *> *records) {
                @autoreleasepool {
                    NSMutableArray<WKWebsiteDataRecord *> *matchingRecords = [NSMutableArray array];
                    for (WKWebsiteDataRecord *record in records) {
                        if (sip_domain_matches_list(record.displayName, targets)) {
                            [matchingRecords addObject:record];
                        }
                    }
                    if (matchingRecords.count == 0) {
                        dispatch_group_leave(grp);
                        return;
                    }
                    int count = (int)matchingRecords.count;
                    [store removeDataOfTypes:storageTypes forDataRecords:matchingRecords completionHandler:^{
                        storageDeleted += count;
                        dispatch_group_leave(grp);
                    }];
                }
            }];

            dispatch_group_notify(grp, dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
                dispatch_semaphore_signal(sem);
            });
        }
    });

    dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC));
    dispatch_semaphore_wait(sem, timeout);
    return cookieDeleted + storageDeleted;
}

void sip_free_cstr(char *ptr) {
    if (ptr) {
        free(ptr);
    }
}
